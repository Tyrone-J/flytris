import { describe, expect, it } from 'vitest'
import { BOARD_COLS, TOTAL_ROWS, TetrisEngine, mulberry32 } from '../tetris/engine'
import { N_PLACEMENTS, bestPlacement, listPlacements, placementIndex, teacherAction } from './planner'

describe('maestro', () => {
  it('encuentra la colocación que limpia una línea y la ejecuta', () => {
    const e = new TetrisEngine({ rng: mulberry32(1) })
    // Fila inferior con un hueco en la columna 9; la pieza actual es una I.
    for (let c = 0; c < BOARD_COLS - 1; c++) e.board[TOTAL_ROWS - 1][c] = 8
    e.piece = e._spawnPiece('I')
    const plan = bestPlacement(e)!
    expect(plan.lines).toBe(1)
    let cleared = 0
    for (let i = 0; i < 20 && cleared === 0; i++) {
      const a = teacherAction(e, plan)
      cleared = e.applyAction(a)
      if (a === 'hardDrop') break
    }
    expect(cleared).toBe(1)
  })

  it('los índices de colocación son únicos y caben en la salida', () => {
    const e = new TetrisEngine({ rng: mulberry32(2) })
    e.piece = e._spawnPiece('T')
    const ps = listPlacements(e)
    const idx = ps.map(placementIndex)
    expect(new Set(idx).size).toBe(ps.length)
    expect(Math.max(...idx)).toBeLessThan(N_PLACEMENTS)
    expect(Math.min(...idx)).toBeGreaterThanOrEqual(0)
  })
})
