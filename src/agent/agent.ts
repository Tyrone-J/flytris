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
import { Readout, type MapShape, type ReadoutParams, type ReadoutWeights } from './readout'
import { N_PLACEMENTS, bestPlacement, listPlacements, placementIndex, teacherAction, type Placement } from './planner'
import { DRILL_MAPS, RANDOM_DRILL, applyDrill, randomDrill, type DrillMap } from './drills'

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
  /**
   * Ejercicios: fracción de partidas que empiezan con un tablero casi lleno donde una o dos piezas
   * limpian una línea. La recompensa llega cada pocas piezas en vez de cada treinta.
   */
  drillRate: number
  /** Mapas de entrenamiento habilitados (índices de DRILL_MAPS; RANDOM_DRILL = mapa aleatorio). */
  drillMaps: number[]
  /** Modo teclas: tras este número de pulsaciones sobre la misma pieza se suelta sola (evita dudar sin fin). */
  maxKeysPerPiece: number
  /** Aprendizaje en vivo de la lectura (refuerzo e imitación). Se apaga para recoger datos o evaluar. */
  learnOnline: boolean
  /**
   * Si la lectura ve también las neuronas visuales de entrada (Tm de la médula). Sin ellas, la forma de la
   * pieza casi no se decodifica aguas abajo (scripts/compare-brains.ts) y la mosca no puede jugar.
   */
  readInputs: boolean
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
  drillRate: 0.4,
  drillMaps: [RANDOM_DRILL, ...DRILL_MAPS.map((_, i) => i)],
  maxKeysPerPiece: 24,
  learnOnline: true,
  readInputs: true,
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
/** Decaimiento por ventana de la traza de spikes que ve la lectura (0 = sin memoria). */
export const TRACE_DECAY = 0.5
/** log(1 + 30 spikes): normaliza el mapa retinotópico a ~[0, 1]. */
const MAP_SCALE = Math.log1p(30)
const ALL_KEYS = new Uint8Array(ACTIONS.length).fill(1)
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
  /** true si la partida empezó como ejercicio (tablero preparado). */
  drill?: boolean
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
  /** Memoria corta: spikes recientes con decaimiento, para que la lectura sepa qué acaba de pasar. */
  private readonly featTrace: Float32Array
  private readonly valid = new Uint8Array(N_PLACEMENTS)
  private isDrill = false
  /** Nombre del mapa de entrenamiento de la partida actual (null si es una partida normal). */
  drillName: string | null = null
  private currentMap: DrillMap | null = null
  /** Grabador para el entrenamiento offline: (entrada normalizada, etiqueta del maestro, máscara válida). */
  recorder: ((x: Float32Array, target: number, valid: Uint8Array, scores: Float32Array | null, map: Float32Array) => void) | null = null
  /** Mapa retinotópico para la rama convolucional: canales tablero, pieza, sombra y lóbulo óptico (campos receptivos). */
  readonly mapShape: MapShape = { C: 4, H: BOARD_ROWS, W: BOARD_COLS }
  readonly map: Float32Array
  private readonly mapCells: Int32Array[][] // [canal][celda] → neuronas
  private readonly mapTrace: Float32Array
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
  private microKeys = 0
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
    this.featureIdx = this.opts.readInputs
      ? Int32Array.from({ length: data.n }, (_, i) => i)
      : Int32Array.from({ length: data.n }, (_, i) => i).filter((i) => !inputs.has(i))
    this.features = new Float32Array(this.featureIdx.length)
    this.featTrace = new Float32Array(this.featureIdx.length)
    // Mapa retinotópico: canales 0-2 = retina (ambos ojos), canal 3 = neuronas con campo receptivo conocido.
    const { C, H, W } = this.mapShape
    this.map = new Float32Array(C * H * W)
    this.mapTrace = new Float32Array(data.n)
    const cells: number[][][] = Array.from({ length: C }, () => Array.from({ length: H * W }, () => []))
    const R = io.retinas
    const pairs: [number, (typeof R)[keyof typeof R][]][] = [[0, [R.board_left, R.board_right]], [1, [R.piece_left, R.piece_right]], [2, [R.ghost_left, R.ghost_right]]]
    for (const [ch, grids] of pairs) for (const g of grids) for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) cells[ch][r * W + c].push(...g[r][c])
    if (io.rf) for (let k = 0; k < io.rf.idx.length; k++) cells[3][io.rf.row[k] * W + io.rf.col[k]].push(io.rf.idx[k])
    this.mapCells = cells.map((ch) => ch.map((list) => Int32Array.from(list)))

    this.microReadout = new Readout(this.featureIdx.length, ACTIONS.length, this.opts.readout, rng, this.mapShape)
    this.macroReadout = new Readout(this.featureIdx.length, N_PLACEMENTS, this.opts.readout, rng, this.mapShape)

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

  /** Entrada de la lectura: log(1 + traza de spikes) normalizada a norma 1. */
  private computeFeatures() {
    const f = this.features, tr = this.featTrace, counts = this.net.counts, idx = this.featureIdx
    let norm = 0
    for (let j = 0; j < f.length; j++) {
      tr[j] = tr[j] * TRACE_DECAY + counts[idx[j]]
      f[j] = tr[j] > 0.05 ? Math.log1p(tr[j]) : 0
      norm += f[j] * f[j]
    }
    norm = Math.sqrt(norm) || 1
    for (let j = 0; j < f.length; j++) f[j] /= norm

    // Mapa retinotópico: media de log(1 + traza) de las neuronas de cada celda, escalada a ~[0, 1].
    const mt = this.mapTrace, map = this.map, cells = this.mapCells
    const { C, H, W } = this.mapShape
    for (let ch = 0; ch < C; ch++) {
      for (let cell = 0; cell < H * W; cell++) {
        const list = cells[ch][cell]
        let s = 0
        for (let q = 0; q < list.length; q++) {
          const i = list[q]
          mt[i] = mt[i] * TRACE_DECAY + counts[i]
          s += Math.log1p(mt[i])
        }
        map[ch * H * W + cell] = list.length ? s / (list.length * MAP_SCALE) : 0
      }
    }
  }

  private groupRate(idx: Int32Array): number {
    return idx.length ? (this.net.countGroup(idx) / idx.length) * (1000 / this.opts.windowMs) : 0
  }

  /** Elige dónde va la pieza actual a partir de la actividad del cerebro (o del maestro). */
  private think() {
    const { engine, opts, features: f, valid } = this
    this.computeFeatures()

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
    const best = this.guided || this.recorder ? bestPlacement(engine)! : null
    if (this.recorder && best) {
      // puntuación del maestro de cada colocación válida (para etiquetas suaves)
      const scores = new Float32Array(N_PLACEMENTS).fill(-Infinity)
      for (const p of placements) scores[placementIndex(p)] = p.score
      this.recorder(f, placementIndex(best), valid, scores, this.map)
    }
    const chosen = this.macroReadout.act(f, valid, this.guided && best ? placementIndex(best) : undefined, this.map)
    if (this.guided && best && opts.learnOnline) this.macroReadout.imitate(placementIndex(best))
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
      this.computeFeatures()

      // Las lecciones se cuentan por pieza (no por pulsación): 10 piezas seguidas guiadas.
      if (this.microNewPiece) {
        this.microNewPiece = false
        this.microKeys = 0
        if (this.lessonLeft > 0) this.lessonLeft--
        else if (opts.hintRate > 0 && this.rng() < opts.hintRate / (LESSON_PIECES * Math.max(0.05, 1 - opts.hintRate))) {
          this.lessonLeft = LESSON_PIECES - 1
        }
        this.guided = this.lessonLeft > 0 || opts.hintRate >= 1
        this.shadowPlan = this.guided || opts.shadowTeacher > 0 || this.recorder ? bestPlacement(engine) : null
      }

      // Tecla que pulsaría el maestro ahora mismo (si hay lección o maestro de fondo).
      const teacherIdx = this.shadowPlan ? ACTIONS.indexOf(teacherAction(engine, this.shadowPlan)) : -1

      // Todas las 7 acciones físicas están disponibles libremente
      const valid = ALL_KEYS
      if (this.recorder && teacherIdx >= 0) this.recorder(f, teacherIdx, valid, null, this.map)
      const chosenIdx = this.microReadout.act(f, valid, this.guided && teacherIdx >= 0 ? teacherIdx : undefined, this.map)
      if (teacherIdx >= 0 && opts.learnOnline) {
        // En lección: copia completa. Fuera de lección: corrección débil del maestro de fondo.
        this.microReadout.imitate(teacherIdx, this.guided ? 1 : opts.shadowTeacher)
      }
      // Tope de pulsaciones por pieza: si lleva demasiadas, la suelta (la lectura sigue aprendiendo igual).
      const action: Action = ++this.microKeys > opts.maxKeysPerPiece ? 'hardDrop' : ACTIONS[chosenIdx]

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
        if (opts.learnOnline) this.microReadout.learn(reward)
        else this.microReadout.clearTrajectory()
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
      if (opts.learnOnline) this.macroReadout.learn(reward)
      else this.macroReadout.clearTrajectory()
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
      decisions: this.decisions, reward: this.episodeReward, drill: this.isDrill,
    })
    if (this.history.length > 1000) {
      this.history.splice(0, this.history.length - 1000)
    }
    this.episode++
    this.beginEpisode(undefined)
  }

  /**
   * Empieza una partida nueva. `sel`: undefined = sorteo normal de ejercicio; 'same' = repetir el mapa actual;
   * null = partida normal sin mapa; número = ese mapa (RANDOM_DRILL = aleatorio nuevo).
   */
  private beginEpisode(sel: number | 'same' | null | undefined) {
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
    this.featTrace.fill(0)
    this.mapTrace.fill(0)
    this.engine.reset()
    if (sel === undefined) this.startDrillMaybe()
    else this.startWithMap(sel === 'same' ? this.currentMap : sel === null ? null : sel === RANDOM_DRILL || !DRILL_MAPS[sel] ? randomDrill(this.rng) : DRILL_MAPS[sel])
    // pendingReward se conserva: la mosca "siente" el top-out (amargo) al empezar la siguiente partida.
    this.episodeReward = 0
    this.decisions = 0
  }

  /** Reinicia la partida a mano (no cuenta en el historial). Ver beginEpisode para `sel`. */
  restartEpisode(sel: number | 'same' | null) {
    this.pendingReward = 0
    this.beginEpisode(sel)
  }

  private startWithMap(map: DrillMap | null) {
    const { engine } = this
    this.isDrill = !!map
    this.currentMap = map
    this.drillName = map?.name ?? null
    if (map) applyDrill(engine, map)
    this.prevFeat = boardFeatures(engine.getObservation().board)
  }

  /**
   * Ejercicio: rellena 1-4 filas del fondo dejando un hueco de 1-3 columnas de ancho, de modo que
   * una o dos piezas bien puestas limpian líneas. Con probabilidad drillRate al empezar una partida.
   */
  private startDrillMaybe() {
    const { opts } = this
    const maps = opts.drillMaps
    const drill = opts.drillRate > 0 && maps.length > 0 && this.rng() < opts.drillRate
    let map: DrillMap | null = null
    if (drill) {
      const pick = maps[Math.floor(this.rng() * maps.length)]
      map = pick === RANDOM_DRILL || !DRILL_MAPS[pick] ? randomDrill(this.rng) : DRILL_MAPS[pick]
    }
    this.startWithMap(map)
  }

  /** Estado aprendido: pesos KC→MBON + capa de lectura activa y, con `bothModes`, también la del otro modo. */
  exportWeights(bothModes = false): SavedWeights {
    const other = this.readout === this.macroReadout ? this.microReadout : this.macroReadout
    return {
      plastic: this.net.getPlasticWeights(),
      readout: this.readout.getWeights(),
      mode: this.opts.controlMode ?? 'micro',
      baseline: this.readout.baseline,
      ...(bothModes && { other: { readout: other.getWeights(), baseline: other.baseline } }),
      episode: this.episode,
      history: this.history.slice(),
    }
  }

  /** Devuelve false si lo guardado no corresponde a este cerebro/lectura. */
  importWeights(s: SavedWeights): boolean {
    if (!s.readout || s.plastic.length !== this.net.plasticCount) return false
    const [target, other] = s.mode === 'macro' ? [this.macroReadout, this.microReadout] : [this.microReadout, this.macroReadout]
    if (!target.setWeights(s.readout)) return false
    if (s.other && other.setWeights(s.other.readout)) other.baseline = s.other.baseline
    this.net.setPlasticWeights(s.plastic)
    target.baseline = s.baseline
    this.episode = s.episode
    this.history.splice(0, this.history.length, ...s.history)
    return true
  }

  /** Carga solo una capa de lectura (pesos preentrenados por imitación). Devuelve false si no encaja. */
  importReadout(w: ReadoutWeights): boolean {
    const target = w.nOut === this.macroReadout.nOut ? this.macroReadout : this.microReadout
    return target.setWeights(w)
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
    this.featTrace.fill(0)
    this.engine.reset()
    this.startDrillMaybe()
  }
}
