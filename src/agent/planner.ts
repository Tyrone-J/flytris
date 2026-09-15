// Colocaciones de la pieza actual (rotación + columna) y "maestro": un jugador clásico de Tetris
// (heurística de Dellacherie/Lee) que de vez en cuando guía la pata de la mosca.

import { BOARD_COLS, ROTATIONS, TOTAL_ROWS, TetrisEngine, type Action } from '../tetris/engine'

export interface Placement { r: number; x: number; lines: number; score: number }

/** Índice de cada colocación en la salida de la mosca: 4 rotaciones × 12 columnas (x de -2 a 9). */
export const X_MIN = -2
export const N_PLACEMENTS = 4 * (BOARD_COLS - X_MIN)
export const placementIndex = (p: { r: number; x: number }) => p.r * (BOARD_COLS - X_MIN) + (p.x - X_MIN)

const W = { lines: 0.76, height: -0.51, holes: -0.36, bump: -0.18 }

function evaluate(board: number[][], matrix: number[][], x: number, y: number) {
  const b = board.map((row) => row.slice())
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      if (matrix[i][j] !== 0 && y + i >= 0) b[y + i][x + j] = matrix[i][j]
  let lines = 0
  for (let r = TOTAL_ROWS - 1; r >= 0; r--) {
    if (b[r].every((v) => v !== 0)) { b.splice(r, 1); b.unshift(Array(BOARD_COLS).fill(0)); lines++; r++ }
  }
  let agg = 0, holes = 0, bump = 0, prev = -1
  for (let c = 0; c < BOARD_COLS; c++) {
    let top = TOTAL_ROWS
    for (let r = 0; r < TOTAL_ROWS; r++) if (b[r][c]) { top = r; break }
    const h = TOTAL_ROWS - top
    agg += h
    for (let r = top + 1; r < TOTAL_ROWS; r++) if (!b[r][c]) holes++
    if (prev >= 0) bump += Math.abs(h - prev)
    prev = h
  }
  return { lines, score: W.lines * lines + W.height * agg + W.holes * holes + W.bump * bump }
}

/** Todas las colocaciones alcanzables de la pieza actual, evaluadas. */
export function listPlacements(engine: TetrisEngine): Placement[] {
  const { s, y: y0 } = engine.piece
  const out: Placement[] = []
  const rotations = s === 'O' ? [0] : [0, 1, 2, 3]
  for (const r of rotations) {
    const m = ROTATIONS[s][r]
    for (let x = X_MIN; x < BOARD_COLS; x++) {
      if (!engine._canPlace(m, x, y0)) continue
      let y = y0
      while (engine._canPlace(m, x, y + 1)) y++
      out.push({ r, x, ...evaluate(engine.board, m, x, y) })
    }
  }
  return out
}

/** Mejor colocación según el maestro. */
export function bestPlacement(engine: TetrisEngine): Placement | null {
  let best: Placement | null = null
  for (const p of listPlacements(engine)) if (!best || p.score > best.score) best = p
  return best
}

/** Siguiente botón para llegar a la colocación elegida. */
export function teacherAction(engine: TetrisEngine, plan: { r: number; x: number }): Action {
  const p = engine.piece
  if (p.r !== plan.r) return (plan.r - p.r + 4) % 4 === 3 ? 'rotateCCW' : 'rotateCW'
  if (p.x < plan.x) return 'right'
  if (p.x > plan.x) return 'left'
  return 'hardDrop'
}
