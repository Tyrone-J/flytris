// La mosca completa: ve el tablero, piensa con el conectoma, pulsa un botón y siente la recompensa.
//
// Cada decisión:
//   1. el tablero se codifica en los fotorreceptores (VisualEncoder)
//   2. la red LIF corre `windowMs` ms; si en la decisión anterior hubo recompensa, en esta ventana
//      llegan también las "sensaciones": azúcar (neuronas sugar/water + PAM) o amargo (bitter)
//   3. la capa de lectura convierte los spikes de DNs + MBONs en un botón
//   4. el motor de Tetris ejecuta el botón y avanza `windowMs` de gravedad
//   5. la dopamina medida en las PAM modifica las sinapsis KC→MBON y la recompensa entrena la lectura

import { ACTIONS, BOARD_COLS, BOARD_ROWS, TetrisEngine, mulberry32, type Action } from '../tetris/engine'
import { LifNetwork, type BrainData, type LifParams } from '../brain/lif'
import { VisualEncoder } from './encoder'
import type { ConnectomeIO } from './io'
import type { SavedWeights } from './protocol'
import { Readout, type ReadoutParams } from './readout'
import { bestPlacement, teacherAction, type Placement } from './planner'

export interface AgentOptions {
  windowMs: number
  gravityMs: number
  /** Recompensa pequeña por mejorar o empeorar el tablero (huecos, altura) además de las líneas. */
  shaping: boolean
  /** Fracción de piezas en las que el maestro guía la pata de la mosca (0 = nunca, 1 = siempre). */
  hintRate: number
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
  sugarHz: 150,
  bitterHz: 150,
  pamHz: 60,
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
  action: Action
  actionIndex: number
  probs: number[]
  reward: number
  cleared: number
  gameOver: boolean
  /** true si esta acción la guió el maestro. */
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
  private plan: Placement | null = null
  private lessonLeft = 0
  private newPiece = true
  private guidedSteps = 0
  private readonly encoder: VisualEncoder
  private readonly featureIdx: Int32Array
  private readonly features: Float32Array
  private readonly groupIdx: Record<ActivityGroup, Int32Array>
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
    this.engine = new TetrisEngine({ gravityMs: this.opts.gravityMs, rng })
    this.engine.events = {
      onLinesCleared: (n) => { this.events.cleared += n },
      onLock: () => { this.events.locked = true },
      onGameOver: () => { this.events.over = true },
    }
    this.encoder = new VisualEncoder(io)
    this.featureIdx = Int32Array.from(new Set([...io.groups.DN, ...io.groups.MBON]))
    this.features = new Float32Array(this.featureIdx.length)
    this.readout = new Readout(this.featureIdx.length, this.opts.readout, rng)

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

  decide(): DecisionResult {
    const { net, engine, opts } = this
    const obs = engine.getObservation()
    this.encoder.encode(obs, net.inputRate)
    this.setSensation(this.pendingReward)

    net.resetCounts()
    net.run(opts.windowMs)

    // Dopamina = actividad PAM por encima de su media reciente.
    const pamRate = this.groupRate(this.groupIdx.PAM)
    const dopamine = Math.max(-1, Math.min(1, (pamRate - this.pamBaseline) / Math.max(5, this.pamBaseline)))
    this.pamBaseline += 0.05 * (pamRate - this.pamBaseline)
    if (Math.abs(dopamine) > 0.05) net.applyDopamine(dopamine, opts.dopamineEta)

    const f = this.features
    const counts = net.counts
    for (let j = 0; j < f.length; j++) f[j] = Math.log1p(counts[this.featureIdx[j]])

    // Con cada pieza nueva, el maestro decide si guía la pata. Las pistas van en "lecciones" de varias
    // piezas seguidas: una sola pieza bien puesta en un tablero desordenado casi nunca limpia una línea.
    if (this.newPiece) {
      this.newPiece = false
      this.guidedSteps = 0
      if (this.lessonLeft > 0) this.lessonLeft--
      else if (opts.hintRate > 0 && this.rng() < opts.hintRate / (LESSON_PIECES * Math.max(0.05, 1 - opts.hintRate))) {
        this.lessonLeft = LESSON_PIECES - 1
      }
      this.plan = this.lessonLeft > 0 || (opts.hintRate >= 1) ? bestPlacement(engine) : null
    }
    let teacher: number | undefined
    if (this.plan) {
      const a = this.guidedSteps++ > 15 ? 'hardDrop' : teacherAction(engine, this.plan)
      teacher = ACTIONS.indexOf(a)
    }
    const actionIndex = this.readout.act(f, teacher)
    if (teacher !== undefined) this.readout.imitate(teacher)
    const action = ACTIONS[actionIndex]

    this.events = { cleared: 0, locked: false, over: false }
    engine.applyAction(action)
    engine.tick(opts.windowMs)
    if (this.events.locked) {
      this.newPiece = true
      if (!this.plan) this.linesSolo += this.events.cleared
    }

    let reward = LINE_REWARD[Math.min(4, this.events.cleared)]
    if (this.events.locked && opts.shaping) {
      const feat = boardFeatures(engine.getObservation().board)
      reward += -0.3 * (feat.holes - this.prevFeat.holes) - 0.03 * (feat.aggHeight - this.prevFeat.aggHeight - 4 + 10 * this.events.cleared)
      this.prevFeat = feat
    }
    if (this.events.locked && opts.shaping) {
      // Cerca del top-out: cada pieza que deja la torre alta duele un poco, para que aprenda a bajarla.
      const danger = boardFeatures(engine.getObservation().board).maxHeight - 10
      if (danger > 0) reward -= 0.08 * danger
    }
    if (this.events.over) reward -= TOP_OUT_PENALTY
    this.readout.learn(reward)
    this.pendingReward = reward
    this.episodeReward += reward
    this.decisions++

    const rates = {} as Record<ActivityGroup, number>
    for (const g of ACTIVITY_GROUPS) rates[g] = this.groupRate(this.groupIdx[g])
    const result: DecisionResult = {
      action, actionIndex, probs: Array.from(this.readout.probs), reward,
      cleared: this.events.cleared, gameOver: this.events.over, guided: teacher !== undefined, rates, dopamine,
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
    this.lessonLeft = 0
    this.newPiece = true
    this.engine.reset()
    this.readout.resetTrace()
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

  importWeights(s: SavedWeights) {
    this.net.setPlasticWeights(s.plastic)
    if (s.W.length !== this.readout.W.length) throw new Error('capa de lectura de tamaño distinto')
    this.readout.W.set(s.W)
    this.readout.b.set(s.b)
    this.readout.baseline = s.baseline
    this.episode = s.episode
    this.history.splice(0, this.history.length, ...s.history)
  }
}
