// La mosca completa: ve el tablero, piensa con el conectoma dónde poner la pieza, pulsa los botones
// para llevarla ahí y siente la recompensa.
//
// Con cada pieza nueva:
//   1. el tablero se codifica en las neuronas visuales (VisualEncoder) y la red LIF corre `windowMs` ms
//   2. la capa de lectura convierte los spikes (descendentes + MBON + proyección visual) en una
//      colocación: rotación y columna. Si hay lección, el maestro impone la suya y la mosca la copia
//   3. en las decisiones siguientes la mosca pulsa un botón por ventana (girar, mover, soltar);
//      el cerebro sigue corriendo con la vista del tablero
//   4. al bloquear la pieza llega la recompensa: azúcar + PAM si es buena, amargo si es mala;
//      la dopamina medida en las PAM modifica las sinapsis KC→MBON y la recompensa entrena la lectura

import { BOARD_COLS, BOARD_ROWS, TetrisEngine, mulberry32, type Action } from '../tetris/engine'
import { LifNetwork, type BrainData, type LifParams } from '../brain/lif'
import { VisualEncoder } from './encoder'
import type { ConnectomeIO } from './io'
import type { SavedWeights } from './protocol'
import { Readout, type ReadoutParams } from './readout'
import { N_PLACEMENTS, bestPlacement, listPlacements, placementIndex, teacherAction, type Placement } from './planner'

export interface AgentOptions {
  windowMs: number
  gravityMs: number
  /** Recompensa pequeña por mejorar o empeorar el tablero (huecos, altura) además de las líneas. */
  shaping: boolean
  /** Fracción de piezas en las que el maestro guía la pata de la mosca (0 = nunca, 1 = siempre). */
  hintRate: number
  /** Pasos de deliberación/pensamiento al aparecer una nueva pieza antes de moverse. */
  thinkingSteps?: number
  /** Pasos de pausa de puntería al alinearse con la columna objetivo antes del hardDrop. */
  dropSteps?: number
  sugarHz: number
  bitterHz: number
  pamHz: number
  dopamineEta: number
  seed: number
  lif?: Partial<LifParams>
  readout?: Partial<ReadoutParams>
}

export const DEFAULT_AGENT: AgentOptions = {
  windowMs: 100,
  gravityMs: 1000,
  shaping: true,
  hintRate: 0.3,
  thinkingSteps: 2,
  dropSteps: 1,
  // El azúcar a 150 Hz (Shiu) incendia todo el cuerpo pedunculado; con menos, la sensación es más local.
  sugarHz: 50,
  bitterHz: 80,
  pamHz: 40,
  dopamineEta: 0.02,
  seed: 1,
}

export const LINE_REWARD = [0, 1, 3, 5, 8]
/** Sensación mala al hacer top-out (perder): llega al cerebro como amargo en la siguiente ventana. */
export const TOP_OUT_PENALTY = 3
/** Piezas seguidas que guía el maestro en cada lección. */
export const LESSON_PIECES = 10

export const ACTIVITY_GROUPS = ['visual', 'KC', 'MBON', 'PAM', 'DN', 'sugar', 'bitter'] as const
export type ActivityGroup = (typeof ACTIVITY_GROUPS)[number]

export interface DecisionResult {
  /** Botón pulsado en esta ventana. */
  action: Action
  /** Colocación elegida para la pieza actual. */
  target: { r: number; x: number } | null
  /** Probabilidad que dio la mosca a esa colocación. */
  confidence: number
  /** Preferencia por columna (suma de probabilidades sobre rotaciones), 10 valores. */
  columnProbs: number[]
  /** true si la mosca acaba de elegir la colocación en esta ventana. */
  thought: boolean
  /** true si la mosca está procesando/pensando antes de actuar. */
  thinking?: boolean
  /** true si la mosca está alineada sobre la columna objetivo apuntando antes del drop. */
  aiming?: boolean
  reward: number
  cleared: number
  gameOver: boolean
  /** true si esta pieza la guía el maestro. */
  guided: boolean
  /** Hz medios por grupo en esta ventana. */
  rates: Record<ActivityGroup, number>
  dopamine: number
}

export interface EpisodeStats {
  episode: number
  lines: number
  /** Líneas limpiadas sin ayuda del maestro. */
  linesSolo: number
  pieces: number
  decisions: number
  reward: number
}

export function boardFeatures(board: Uint8Array) {
  let holes = 0, maxHeight = 0, aggHeight = 0
  for (let c = 0; c < BOARD_COLS; c++) {
    let top = BOARD_ROWS
    for (let r = 0; r < BOARD_ROWS; r++) if (board[r * BOARD_COLS + c]) { top = r; break }
    const h = BOARD_ROWS - top
    aggHeight += h
    if (h > maxHeight) maxHeight = h
    for (let r = top + 1; r < BOARD_ROWS; r++) if (!board[r * BOARD_COLS + c]) holes++
  }
  return { holes, maxHeight, aggHeight }
}

export class FlyAgent {
  readonly io: ConnectomeIO
  readonly net: LifNetwork
  readonly engine: TetrisEngine
  readonly readout: Readout
  readonly opts: AgentOptions
  readonly history: EpisodeStats[] = []

  episode = 0
  linesSolo = 0
  private readonly rng: () => number
  private readonly encoder: VisualEncoder
  private readonly featureIdx: Int32Array
  private readonly features: Float32Array
  private readonly valid = new Uint8Array(N_PLACEMENTS)
  private readonly groupIdx: Record<ActivityGroup, Int32Array>
  private plan: Placement | null = null
  private thinkingLeft = 0
  private dropLeft = 0
  private guided = false
  private lessonLeft = 0
  private steps = 0
  private confidence = 0
  private columnProbs: number[] = Array(BOARD_COLS).fill(0.1)
  private pendingReward = 0
  private pamBaseline = 0
  private episodeReward = 0
  private decisions = 0
  private events = { cleared: 0, locked: false, over: false }
  private prevFeat = { holes: 0, aggHeight: 0 }

  constructor(data: BrainData, io: ConnectomeIO, opts: Partial<AgentOptions> = {}) {
    this.opts = { ...DEFAULT_AGENT, ...opts }
    this.io = io
    const rng = mulberry32(this.opts.seed)
    this.rng = rng
    this.net = new LifNetwork(data, io.groups.KC, io.groups.MBON, this.opts.lif)
    this.net.seed(this.opts.seed)
    // La bolsa de piezas es distinta en cada partida; la semilla solo fija la red y la capa de lectura.
    this.engine = new TetrisEngine({ gravityMs: this.opts.gravityMs, rng: mulberry32((Math.random() * 2 ** 32) >>> 0) })
    this.engine.events = {
      onLinesCleared: (n) => { this.events.cleared += n },
      onLock: () => { this.events.locked = true },
      onGameOver: () => { this.events.over = true },
    }
    this.encoder = new VisualEncoder(io)
    this.featureIdx = Int32Array.from(new Set([...io.groups.DN, ...io.groups.MBON, ...(io.groups.VPN ?? [])]))
    this.features = new Float32Array(this.featureIdx.length)
    this.readout = new Readout(this.featureIdx.length, N_PLACEMENTS, this.opts.readout, rng)

    const visual = new Set<number>()
    for (const g of Object.values(io.retinas)) for (const row of g) for (const cell of row) for (const i of cell) visual.add(i)
    this.groupIdx = {
      visual: Int32Array.from(visual),
      KC: Int32Array.from(io.groups.KC),
      MBON: Int32Array.from(io.groups.MBON),
      PAM: Int32Array.from(io.groups.PAM),
      DN: Int32Array.from(io.groups.DN),
      sugar: Int32Array.from(io.groups.sugar),
      bitter: Int32Array.from(io.groups.bitter),
    }
  }

  private setSensation(reward: number) {
    const rates = this.net.inputRate
    const { sugar, bitter, PAM } = this.groupIdx
    const pos = Math.min(1, Math.max(0, reward))
    const neg = Math.min(1, Math.max(0, -reward))
    for (const i of sugar) rates[i] = pos * this.opts.sugarHz
    for (const i of PAM) rates[i] = pos * this.opts.pamHz
    for (const i of bitter) rates[i] = neg * this.opts.bitterHz
  }

  private groupRate(idx: Int32Array): number {
    return idx.length ? (this.net.countGroup(idx) / idx.length) * (1000 / this.opts.windowMs) : 0
  }

  /** Elige dónde va la pieza actual a partir de la actividad del cerebro (o del maestro). */
  private think() {
    const { engine, opts, features: f, valid } = this
    const counts = this.net.counts
    let norm = 0
    for (let j = 0; j < f.length; j++) { f[j] = Math.log1p(counts[this.featureIdx[j]]); norm += f[j] * f[j] }
    norm = Math.sqrt(norm) || 1
    for (let j = 0; j < f.length; j++) f[j] /= norm

    const placements = listPlacements(engine)
    valid.fill(0)
    for (const p of placements) valid[placementIndex(p)] = 1
    if (placements.length === 0) { this.plan = { r: engine.piece.r, x: engine.piece.x, lines: 0, score: 0 }; return }

    // Lecciones del maestro: varias piezas seguidas, porque una sola pieza bien puesta en un tablero
    // desordenado casi nunca limpia una línea.
    if (this.lessonLeft > 0) this.lessonLeft--
    else if (opts.hintRate > 0 && this.rng() < opts.hintRate / (LESSON_PIECES * Math.max(0.05, 1 - opts.hintRate))) {
      this.lessonLeft = LESSON_PIECES - 1
    }
    this.guided = this.lessonLeft > 0 || opts.hintRate >= 1
    const best = this.guided ? bestPlacement(engine)! : null
    const chosen = this.readout.act(f, valid, best ? placementIndex(best) : undefined)
    if (best) this.readout.imitate(placementIndex(best))
    this.plan = placements.find((p) => placementIndex(p) === chosen) ?? placements[0]
    this.confidence = this.readout.probs[chosen]
    const cols = Array(BOARD_COLS).fill(0)
    for (const p of placements) cols[Math.min(BOARD_COLS - 1, Math.max(0, p.x + 1))] += this.readout.probs[placementIndex(p)]
    this.columnProbs = cols
    this.steps = 0
  }

  decide(): DecisionResult {
    const { net, engine, opts } = this
    if (engine.gameOver) this.endEpisode() // seguridad: nunca quedarse en una partida perdida
    const obs = engine.getObservation()
    this.encoder.encode(obs, net.inputRate)
    this.setSensation(this.pendingReward)
    this.pendingReward = 0

    net.resetCounts()
    net.run(opts.windowMs)

    // Dopamina = actividad PAM por encima de su media reciente.
    const pamRate = this.groupRate(this.groupIdx.PAM)
    const dopamine = Math.max(-1, Math.min(1, (pamRate - this.pamBaseline) / Math.max(5, this.pamBaseline)))
    this.pamBaseline += 0.05 * (pamRate - this.pamBaseline)
    if (Math.abs(dopamine) > 0.05) net.applyDopamine(dopamine, opts.dopamineEta)

    const isNewPiece = this.plan === null
    if (isNewPiece) {
      this.think()
      this.thinkingLeft = opts.thinkingSteps ?? 0
      this.dropLeft = opts.dropSteps ?? 0
    }

    let action: Action = 'none'
    let thinking = false
    let aiming = false

    if (this.thinkingLeft > 0) {
      this.thinkingLeft--
      action = 'none'
      thinking = true
    } else {
      const targetAction = teacherAction(engine, this.plan!)
      if (targetAction === 'hardDrop' && this.dropLeft > 0) {
        this.dropLeft--
        action = 'none'
        aiming = true
      } else {
        action = this.steps++ > 15 ? 'hardDrop' : targetAction
      }
    }

    this.events = { cleared: 0, locked: false, over: false }
    if (action !== 'none') engine.applyAction(action)
    engine.tick(opts.windowMs)

    let reward = 0
    if (this.events.locked) {
      reward += LINE_REWARD[Math.min(4, this.events.cleared)]
      if (opts.shaping) {
        const feat = boardFeatures(engine.getObservation().board)
        reward += -0.3 * (feat.holes - this.prevFeat.holes) - 0.03 * (feat.aggHeight - this.prevFeat.aggHeight - 4 + 10 * this.events.cleared)
        // Cerca del top-out: cada pieza que deja la torre alta duele un poco, para que aprenda a bajarla.
        if (feat.maxHeight > 10) reward -= 0.08 * (feat.maxHeight - 10)
        this.prevFeat = feat
      }
      if (this.events.over) reward -= TOP_OUT_PENALTY
      this.readout.learn(reward)
      if (!this.guided) this.linesSolo += this.events.cleared
      this.pendingReward = reward
      this.plan = null
      this.thinkingLeft = 0
      this.dropLeft = 0
    }
    this.episodeReward += reward
    this.decisions++

    const rates = {} as Record<ActivityGroup, number>
    for (const g of ACTIVITY_GROUPS) rates[g] = this.groupRate(this.groupIdx[g])
    const result: DecisionResult = {
      action,
      target: this.plan ? { r: this.plan.r, x: this.plan.x } : null,
      confidence: this.confidence,
      columnProbs: this.columnProbs,
      thought: isNewPiece,
      thinking,
      aiming,
      reward,
      cleared: this.events.cleared,
      gameOver: this.events.over,
      guided: this.guided,
      rates,
      dopamine,
    }
    if (this.events.over) this.endEpisode()
    return result
  }

  endEpisode() {
    this.history.push({
      episode: this.episode, lines: this.engine.lines, linesSolo: this.linesSolo, pieces: this.engine.piecesPlaced,
      decisions: this.decisions, reward: this.episodeReward,
    })
    this.episode++
    this.linesSolo = 0
    this.plan = null
    this.thinkingLeft = 0
    this.dropLeft = 0
    this.lessonLeft = 0
    this.guided = false
    this.engine.reset()
    // pendingReward se conserva: la mosca "siente" el top-out (amargo) al empezar la siguiente partida.
    this.episodeReward = 0
    this.decisions = 0
    this.prevFeat = { holes: 0, aggHeight: 0 }
  }

  /** Estado aprendido: pesos KC→MBON + capa de lectura. */
  exportWeights(): SavedWeights {
    return {
      plastic: this.net.getPlasticWeights(),
      W: Float32Array.from(this.readout.W),
      b: Float32Array.from(this.readout.b),
      baseline: this.readout.baseline,
      episode: this.episode,
      history: this.history.slice(),
    }
  }

  /** Devuelve false si lo guardado no corresponde a este cerebro/lectura. */
  importWeights(s: SavedWeights): boolean {
    if (s.W.length !== this.readout.W.length || s.plastic.length !== this.net.plasticCount) return false
    this.net.setPlasticWeights(s.plastic)
    this.readout.W.set(s.W)
    this.readout.b.set(s.b)
    this.readout.baseline = s.baseline
    this.episode = s.episode
    this.history.splice(0, this.history.length, ...s.history)
    return true
  }
}
