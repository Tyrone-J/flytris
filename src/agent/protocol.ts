// Mensajes entre la UI y el worker que corre la mosca.

import type { AgentOptions, DecisionResult, EpisodeStats } from './agent'

export type Mode = 'pause' | 'watch' | 'fast'
export type ControlMode = 'micro' | 'macro'

export interface SavedWeights {
  plastic: Float32Array
  W: Float32Array
  b: Float32Array
  baseline: number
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
  | { type: 'speed'; paceMs: number; thinkSteps: number; dropSteps?: number }
  | { type: 'export' }
  | { type: 'import'; weights: SavedWeights }
  | { type: 'reset' }

export type WorkerOut =
  | { type: 'progress'; label: string; loaded: number; total: number }
  | { type: 'ready'; info: BrainInfo }
  | { type: 'frame'; frame: Frame }
  | { type: 'weights'; weights: SavedWeights }
  | { type: 'error'; message: string }
