// Convierte lo que "ve" la mosca en tasas de disparo de neuronas visuales columnares de la médula.
// Este mapeo es artificial: las neuronas reales de cada ojo se ordenan por su posición
// (scripts/build_connectome.py) y cada celda del tablero se proyecta sobre un pequeño grupo,
// como si el tablero fuera una pantalla delante de la mosca. No se usan los fotorreceptores
// porque su señal es graduada e inhibitoria y no se propaga en un modelo de spikes
// (ver scripts/probe-visual.ts).
//   Tm20 → celdas ocupadas del tablero
//   Tm4  → pieza que cae
//   Tm3  → sombra (dónde caería)

import type { Observation } from '../tetris/engine'
import type { ConnectomeIO, Grid } from './io'

export interface EncoderRates {
  on: number
  off: number
}

// 150 Hz (tasa típica de Shiu): con 80 Hz la forma de la pieza casi no se distinguía aguas abajo (scripts/compare-brains.ts).
export const DEFAULT_RATES: EncoderRates = { on: 150, off: 0 }

function setGrid(rates: Float32Array, grid: Grid, r: number, c: number, hz: number) {
  if (r < 0 || r >= grid.length) return
  for (const i of grid[r][c]) rates[i] = hz
}

export class VisualEncoder {
  private readonly io: ConnectomeIO
  private readonly all: Int32Array
  private readonly rates: EncoderRates

  constructor(io: ConnectomeIO, rates: EncoderRates = DEFAULT_RATES) {
    this.io = io
    this.rates = rates
    const s = new Set<number>()
    for (const g of Object.values(io.retinas)) for (const row of g) for (const cell of row) for (const i of cell) s.add(i)
    this.all = Int32Array.from(s)
  }

  encode(obs: Observation, out: Float32Array) {
    const { on, off } = this.rates
    for (let j = 0; j < this.all.length; j++) out[this.all[j]] = off
    const [rows, cols] = this.io.grid
    const R = this.io.retinas
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (obs.board[r * cols + c] !== 0) {
          setGrid(out, R.board_left, r, c, on)
          setGrid(out, R.board_right, r, c, on)
        }
      }
    }
    const shift = obs.ghostY - obs.pieceY
    for (const [r, c] of obs.pieceCells) {
      setGrid(out, R.piece_left, r, c, on)
      setGrid(out, R.piece_right, r, c, on)
      setGrid(out, R.ghost_left, r + shift, c, on)
      setGrid(out, R.ghost_right, r + shift, c, on)
    }
  }
}
