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

import { ACTIONS, BOARD_COLS, BOARD_ROWS, TetrisEngine, mulberry32, type Action } from '../tetris/engine'
import { LifNetwork, type BrainData, type LifParams } from '../brain/lif'
import { VisualEncoder } from './encoder'
import type { ConnectomeIO } from './io'
import type { ControlMode, SavedWeights } from './protocol'
import { Readout, type ReadoutParams } from './readout'
import { N_PLACEMENTS, bestPlacement, listPlacements, placementIndex, teacherAction, type Placement } from './planner'

export interface AgentOptions {
  windowMs: number
  gravityMs: number
  /** Recompensa pequeña por mejorar o empeorar el tablero (huecos, altura) además de las líneas. */
  shaping: boolean
  /** Fracción de piezas en las que el maestro guía la pata de la mosca (0 = nunca, 1 = siempre). */
  hintRate: number
  /**
   * Maestro de fondo (solo modo teclas): en cada pulsación, aunque no haya lección, la lectura recibe una
   * corrección débil hacia la tecla que pulsaría el maestro. 0 = apagado, 1 = tan fuerte como una lección.
   */
  shadowTeacher: number
  /** Pasos de deliberación/pensamiento al aparecer una nueva pieza antes de moverse. */
  thinkingSteps?: number
  /** Pasos de pausa de puntería al alinearse con la columna objetivo antes del hardDrop. */
  dropSteps?: number
  sugarHz: number
  bitterHz: number
  pamHz: number
  /** Tasa de las PPL1 (dopamina de castigo) con la sensación mala máxima. */
  pplHz: number
  dopamineEta: number
  seed: number
  lif?: Partial<LifParams>
  readout?: Partial<ReadoutParams>
  instantPlacement?: boolean
  controlMode?: ControlMode
}

export const DEFAULT_AGENT: AgentOptions = {
  windowMs: 100,
  gravityMs: 1000,
  shaping: true,
  hintRate: 0.3,
  shadowTeacher: 0.3,
  thinkingSteps: 2,
  dropSteps: 1,
  instantPlacement: false,
  controlMode: 'micro',
  // El azúcar a 150 Hz (Shiu) incendia todo el cuerpo pedunculado; con menos, la sensación es más local.
  sugarHz: 50,
  bitterHz: 80,
  pamHz: 40,
  pplHz: 40,
  dopamineEta: 0.02,
  seed: 1,
}

export const LINE_REWARD = [0, 1, 3, 5, 8]
/** Sensación mala al hacer top-out (perder): llega al cerebro como amargo en la siguiente ventana. */
export const TOP_OUT_PENALTY = 3
/** Piezas seguidas que guía el maestro en cada lección. */
export const LESSON_PIECES = 10

export const ACTIVITY_GROUPS = ['visual', 'KC', 'MBON', 'PAM', 'PPL1', 'DN', 'sugar', 'bitter'] as const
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
  /** Preferencia por cada uno de los 7 botones físicos (en modo micro). */
  actionProbs?: number[]
  /** true si la mosca acaba de elegir la colocación en esta ventana. */
  thought: boolean
  /** true si la mosca está procesando/pensando antes de actuar. */
  thinking?: boolean
  /** true si la mosca está alineada sobre la columna objetivo apuntando antes del drop. */
  aiming?: boolean
  /** true si la pieza se bloqueó en el tablero en esta ventana. */
  locked?: boolean
  reward: number
  /** Lo que siente la mosca al bloquear la pieza: >0,1 azúcar (líneas), <−0,1 amargo (huecos, altura, perder), si no nada. */
  feeling: number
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
  readonly microReadout: Readout
  readonly macroReadout: Readout
  readonly opts: AgentOptions
  readonly history: EpisodeStats[] = []

  get readout(): Readout {
    return this.opts.controlMode === 'macro' ? this.macroReadout : this.microReadout
  }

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
  /** Media móvil de la recompensa por pieza: la "expectativa" con la que se compara cada resultado. */
  private rewardMean = 0
  private microNewPiece = true
  /** Colocación que haría el maestro con la pieza actual (se calcula una vez por pieza). */
  private shadowPlan: Placement | null = null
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
    // La lectura ve la actividad de TODO el cerebro menos las neuronas de entrada visual: con solo
    // DN+MBON+VPN casi no llegaba información del tablero (scripts/compare-brains.ts: 68% vs 94% al
    // decodificar qué mitad del tablero está más llena).
    const inputs = new Set<number>()
    for (const g of Object.values(io.retinas)) for (const row of g) for (const cell of row) for (const i of cell) inputs.add(i)
    this.featureIdx = Int32Array.from({ length: data.n }, (_, i) => i).filter((i) => !inputs.has(i))
    this.features = new Float32Array(this.featureIdx.length)
    this.microReadout = new Readout(this.featureIdx.length, ACTIONS.length, this.opts.readout, rng)
    this.macroReadout = new Readout(this.featureIdx.length, N_PLACEMENTS, this.opts.readout, rng)

    const visual = new Set<number>()
    for (const g of Object.values(io.retinas)) for (const row of g) for (const cell of row) for (const i of cell) visual.add(i)
    this.groupIdx = {
      visual: Int32Array.from(visual),
      KC: Int32Array.from(io.groups.KC),
      MBON: Int32Array.from(io.groups.MBON),
      PAM: Int32Array.from(io.groups.PAM),
      PPL1: Int32Array.from(io.groups.PPL1 ?? []),
      DN: Int32Array.from(io.groups.DN),
      sugar: Int32Array.from(io.groups.sugar),
      bitter: Int32Array.from(io.groups.bitter),
    }
  }

  /**
   * Sensación → neuronas. Buena: azúcar + PAM (dopamina de recompensa). Mala: amargo + PPL1 (dopamina de
   * castigo). Zona muerta de ±0,1 para que una pieza normal no produzca nada.
   */
  private setSensation(feeling: number) {
    const rates = this.net.inputRate
    const { sugar, bitter, PAM, PPL1 } = this.groupIdx
    const dead = 0.1
    const pos = Math.min(1, Math.max(0, feeling - dead))
    const neg = Math.min(1, Math.max(0, -feeling - dead))
    for (const i of sugar) rates[i] = pos * this.opts.sugarHz
    for (const i of PAM) rates[i] = pos * this.opts.pamHz
    for (const i of bitter) rates[i] = neg * this.opts.bitterHz
    for (const i of PPL1) rates[i] = neg * this.opts.pplHz
  }

  /**
   * Convierte la recompensa en sensación. Como la dopamina real, codifica el error de predicción:
   * mejor de lo esperado → azúcar; peor → amargo. Así la mosca no "sufre" en cada pieza normal.
   */
  private feel(reward: number, over: boolean): number {
    // Sensación directa: una colocación limpia vale 0 y no se siente; un hueco o una torre alta, amargo;
    // una línea, azúcar; perder, amargo fuerte. (Restar la media hacía que cualquier pieza limpia supiera
    // a azúcar solo por ser mejor que el promedio.) La media se conserva solo como estadística.
    const ordinary = over ? reward + TOP_OUT_PENALTY : reward
    this.rewardMean += 0.05 * (ordinary - this.rewardMean)
    return Math.max(-3, Math.min(3, reward))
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
    const chosen = this.macroReadout.act(f, valid, best ? placementIndex(best) : undefined)
    if (best) this.macroReadout.imitate(placementIndex(best))
    this.plan = placements.find((p) => placementIndex(p) === chosen) ?? placements[0]
    this.confidence = this.macroReadout.probs[chosen]
    const cols = Array(BOARD_COLS).fill(0)
    for (const p of placements) cols[Math.min(BOARD_COLS - 1, Math.max(0, p.x + 1))] += this.macroReadout.probs[placementIndex(p)]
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

    // Dopamina con signo: recompensa (PAM) menos castigo (PPL1). Sin media móvil: una pieza neutra es 0.
    const valence = this.groupRate(this.groupIdx.PAM) - this.groupRate(this.groupIdx.PPL1)
    const dopamine = Math.max(-1, Math.min(1, valence / 20))
    if (Math.abs(dopamine) > 0.05) net.applyDopamine(dopamine, opts.dopamineEta)

    // ──────────────────────────────────────────────────────────────────────────
    // MODO MICRO: Libertad total de botones tecla por tecla
    // ──────────────────────────────────────────────────────────────────────────
    if (opts.controlMode !== 'macro') {
      const f = this.features
      const counts = net.counts
      let norm = 0
      for (let j = 0; j < f.length; j++) { f[j] = Math.log1p(counts[this.featureIdx[j]]); norm += f[j] * f[j] }
      norm = Math.sqrt(norm) || 1
      for (let j = 0; j < f.length; j++) f[j] /= norm

      // Las lecciones se cuentan por pieza (no por pulsación): 10 piezas seguidas guiadas.
      if (this.microNewPiece) {
        this.microNewPiece = false
        if (this.lessonLeft > 0) this.lessonLeft--
        else if (opts.hintRate > 0 && this.rng() < opts.hintRate / (LESSON_PIECES * Math.max(0.05, 1 - opts.hintRate))) {
          this.lessonLeft = LESSON_PIECES - 1
        }
        this.guided = this.lessonLeft > 0 || opts.hintRate >= 1
        this.shadowPlan = this.guided || opts.shadowTeacher > 0 ? bestPlacement(engine) : null
      }

      // Tecla que pulsaría el maestro ahora mismo (si hay lección o maestro de fondo).
      const teacherIdx = this.shadowPlan ? ACTIONS.indexOf(teacherAction(engine, this.shadowPlan)) : -1

      // Todas las 7 acciones físicas están disponibles libremente
      const valid = new Uint8Array(ACTIONS.length).fill(1)
      const chosenIdx = this.microReadout.act(f, valid, this.guided && teacherIdx >= 0 ? teacherIdx : undefined)
      if (teacherIdx >= 0) {
        // En lección: copia completa. Fuera de lección: corrección débil del maestro de fondo.
        this.microReadout.imitate(teacherIdx, this.guided ? 1 : opts.shadowTeacher)
      }
      const action = ACTIONS[chosenIdx]

      this.events = { cleared: 0, locked: false, over: false }
      if (action !== 'none') engine.applyAction(action)
      engine.tick(opts.windowMs)

      let reward = 0
      let feeling = 0
      const wasLocked = this.events.locked
      if (this.events.locked) {
        this.microNewPiece = true
        reward += LINE_REWARD[Math.min(4, this.events.cleared)]
        if (opts.shaping) {
          const feat = boardFeatures(engine.getObservation().board)
          reward += -0.3 * (feat.holes - this.prevFeat.holes) - 0.03 * (feat.aggHeight - this.prevFeat.aggHeight - 4 + 10 * this.events.cleared)
          if (feat.maxHeight > 10) reward -= 0.08 * (feat.maxHeight - 10)
          this.prevFeat = feat
        }
        if (this.events.over) reward -= TOP_OUT_PENALTY
        this.microReadout.learn(reward)
        if (!this.guided) this.linesSolo += this.events.cleared
        feeling = this.feel(reward, this.events.over)
        this.pendingReward = feeling
      }
      this.episodeReward += reward
      this.decisions++

      const rates = {} as Record<ActivityGroup, number>
      for (const g of ACTIVITY_GROUPS) rates[g] = this.groupRate(this.groupIdx[g])
      const result: DecisionResult = {
        action,
        target: null,
        confidence: this.microReadout.probs[chosenIdx],
        columnProbs: this.columnProbs,
        actionProbs: Array.from(this.microReadout.probs),
        thought: false,
        thinking: false,
        aiming: false,
        locked: wasLocked,
        reward,
        feeling,
        cleared: this.events.cleared,
        gameOver: this.events.over,
        guided: this.guided,
        rates,
        dopamine,
      }
      if (this.events.over) this.endEpisode()
      return result
    }

    // ──────────────────────────────────────────────────────────────────────────
    // MODO MACRO: Planificación por colocaciones (rotación + columna)
    // ──────────────────────────────────────────────────────────────────────────
    const isNewPiece = this.plan === null
    if (isNewPiece) {
      this.think()
      this.thinkingLeft = opts.instantPlacement ? 0 : (opts.thinkingSteps ?? 0)
      this.dropLeft = opts.instantPlacement ? 0 : (opts.dropSteps ?? 0)
    }

    let action: Action = 'none'
    let thinking = false
    let aiming = false

    this.events = { cleared: 0, locked: false, over: false }

    if (this.thinkingLeft > 0) {
      this.thinkingLeft--
      action = 'none'
      thinking = true
    } else if (opts.instantPlacement) {
      // Modo Turbo: ejecutar todas las acciones mecánicas hasta hardDrop directamente
      let moves = 0
      while (this.plan && !this.events.locked && !this.events.over) {
        const targetAction = moves++ > 15 ? 'hardDrop' : teacherAction(engine, this.plan)
        engine.applyAction(targetAction)
        action = targetAction
        if (targetAction === 'hardDrop') break
      }
    } else {
      const targetAction = teacherAction(engine, this.plan!)
      if (targetAction === 'hardDrop' && this.dropLeft > 0) {
        this.dropLeft--
        action = 'none'
        aiming = true
      } else {
        action = this.steps++ > 15 ? 'hardDrop' : targetAction
      }
      if (action !== 'none') engine.applyAction(action)
    }

    engine.tick(opts.windowMs)

    let reward = 0
    let feeling = 0
    const wasLocked = this.events.locked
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
      this.macroReadout.learn(reward)
      if (!this.guided) this.linesSolo += this.events.cleared
      feeling = this.feel(reward, this.events.over)
      this.pendingReward = feeling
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
      locked: wasLocked,
      reward,
      feeling,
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
    if (this.history.length > 1000) {
      this.history.splice(0, this.history.length - 1000)
    }
    this.episode++
    this.linesSolo = 0
    this.plan = null
    this.thinkingLeft = 0
    this.dropLeft = 0
    this.lessonLeft = 0
    this.guided = false
    this.microNewPiece = true
    this.shadowPlan = null
    this.microReadout.clearTrajectory()
    this.macroReadout.clearTrajectory()
    this.engine.reset()
    // pendingReward se conserva: la mosca "siente" el top-out (amargo) al empezar la siguiente partida.
    this.episodeReward = 0
    this.decisions = 0
    this.prevFeat = { holes: 0, aggHeight: 0 }
  }

  /** Estado aprendido: pesos KC→MBON + capa de lectura activa. */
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
    if (s.plastic.length !== this.net.plasticCount) return false
    this.net.setPlasticWeights(s.plastic)
    if (s.W.length === this.microReadout.W.length) {
      this.microReadout.W.set(s.W)
      this.microReadout.b.set(s.b)
      this.microReadout.baseline = s.baseline
    } else if (s.W.length === this.macroReadout.W.length) {
      this.macroReadout.W.set(s.W)
      this.macroReadout.b.set(s.b)
      this.macroReadout.baseline = s.baseline
    } else {
      return false
    }
    this.episode = s.episode
    this.history.splice(0, this.history.length, ...s.history)
    return true
  }

  /** Reinicia completamente el aprendizaje del agente a su estado virgen. */
  resetBrain() {
    this.net.resetPlasticWeights()
    this.microReadout.reset()
    this.macroReadout.reset()
    this.episode = 0
    this.linesSolo = 0
    this.history.length = 0
    this.plan = null
    this.thinkingLeft = 0
    this.dropLeft = 0
    this.lessonLeft = 0
    this.guided = false
    this.pendingReward = 0
    this.rewardMean = 0
    this.microNewPiece = true
    this.shadowPlan = null
    this.episodeReward = 0
    this.decisions = 0
    this.prevFeat = { holes: 0, aggHeight: 0 }
    this.engine.reset()
  }
}
