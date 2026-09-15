// "Maestro": un jugador clásico de Tetris que, de vez en cuando, guía la pata de la mosca
// para que vea cómo se limpia una línea y lo sienta como recompensa. Evalúa todas las
// colocaciones posibles de la pieza actual con la heurística de Dellacherie/Lee.

import { BOARD_COLS, ROTATIONS, TOTAL_ROWS, TetrisEngine, type Action } from '../tetris/engine'

export interface Placement { r: number; x: number; lines: number; score: number }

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

/** Mejor colocación (rotación y columna) para la pieza actual, o null si no hay ninguna. */
export function bestPlacement(engine: TetrisEngine): Placement | null {
  const { s, y: y0 } = engine.piece
  let best: Placement | null = null
  const rotations = s === 'O' ? [0] : [0, 1, 2, 3]
  for (const r of rotations) {
    const m = ROTATIONS[s][r]
    for (let x = -2; x < BOARD_COLS; x++) {
      if (!engine._canPlace(m, x, y0)) continue
      let y = y0
      while (engine._canPlace(m, x, y + 1)) y++
      const { lines, score } = evaluate(engine.board, m, x, y)
      if (!best || score > best.score) best = { r, x, lines, score }
    }
  }
  return best
}

/** Siguiente botón para llegar a la colocación elegida. */
export function teacherAction(engine: TetrisEngine, plan: Placement): Action {
  const p = engine.piece
  if (p.r !== plan.r) return (plan.r - p.r + 4) % 4 === 3 ? 'rotateCCW' : 'rotateCW'
  if (p.x < plan.x) return 'right'
  if (p.x > plan.x) return 'left'
  return 'hardDrop'
}
