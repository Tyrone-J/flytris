// Mensajes entre la UI y el worker que corre la mosca.

import type { AgentOptions, DecisionResult, EpisodeStats } from './agent'
import type { ReadoutWeights } from './readout'

export type Mode = 'pause' | 'watch' | 'fast'
export type ControlMode = 'micro' | 'macro'

export interface SavedWeights {
  plastic: Float32Array
  /** Capa de lectura del modo activo al guardar. */
  readout: ReadoutWeights
  mode: ControlMode
  baseline: number
  /**
   * Lectura del otro modo de control. Va en el autoguardado: sin ella, guardar en un modo borraba lo aprendido
   * en el otro. No está en las moscas con nombre (son de un solo modo) ni en guardados antiguos.
   */
  other?: { readout: ReadoutWeights; baseline: number }
  episode: number
  history: EpisodeStats[]
}

export interface Frame {
  mode: Mode
  controlMode?: ControlMode
  board: number[]
  pieceCells: [number, number][]
  ghostCells: [number, number][]
  piece: string
  decision: DecisionResult | null
  episode: number
  lines: number
  linesSolo: number
  pieces: number
  /** Mapa de entrenamiento de la partida actual, si lo hay. */
  drillName: string | null
  history: EpisodeStats[]
  /** Spikes por neurona en la última ventana (para el cerebro 3D). */
  activity: Uint8Array
  decisionsPerSecond: number
  totalDecisions: number
}

export interface BrainInfo {
  neurons: number
  connections: number
  plasticSynapses: number
  readoutInputs: number
  source: string
  randomBaseline: { lines: number; pieces: number }
}

export type WorkerIn =
  | { type: 'init'; options?: Partial<AgentOptions> }
  | { type: 'mode'; mode: Mode }
  | { type: 'controlMode'; mode: ControlMode }
  | { type: 'shaping'; on: boolean }
  | { type: 'hint'; rate: number }
  | { type: 'shadow'; strength: number }
  | { type: 'drill'; rate: number; maps?: number[] }
  | { type: 'speed'; paceMs: number; thinkSteps: number; dropSteps?: number }
  | { type: 'export' }
  | { type: 'import'; weights: SavedWeights }
  | { type: 'reset' }
  | { type: 'loadPretrained'; file?: string }
  | { type: 'saveAs'; name: string }
  /** Reinicia la partida: 'same' repite el mapa actual, null partida normal, número = ese mapa. */
  | { type: 'restart'; map: number | 'same' | null }

export type WorkerOut =
  | { type: 'progress'; label: string; loaded: number; total: number }
  | { type: 'ready'; info: BrainInfo }
  | { type: 'frame'; frame: Frame }
  | { type: 'weights'; weights: SavedWeights; saveAs?: string }
  | { type: 'error'; message: string }
  | { type: 'notice'; message: string }
