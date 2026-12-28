import { describe, expect, it } from 'vitest'
import { BOARD_COLS, TOTAL_ROWS, TetrisEngine, mulberry32 } from '../tetris/engine'
import { DRILL_MAPS, applyDrill, randomDrill } from './drills'

describe('mapas de entrenamiento', () => {
  it('todos los mapas tienen filas de 10 columnas y al menos un hueco por fila', () => {
    for (const m of DRILL_MAPS) for (const row of m.rows) {
      expect(row.length).toBe(BOARD_COLS)
      expect(row.includes('.')).toBe(true)
    }
  })

  it('applyDrill escribe bloques grises (8) en el fondo del tablero', () => {
    const e = new TetrisEngine({ rng: mulberry32(1) })
    applyDrill(e, DRILL_MAPS[0]) // '####.#####'
    const bottom = e.board[TOTAL_ROWS - 1]
    expect(bottom.filter((v) => v === 8).length).toBe(9)
    expect(bottom[4]).toBe(0)
    expect(e.board[TOTAL_ROWS - 2].every((v) => v === 0)).toBe(true)
  })

  it('el mapa aleatorio deja un hueco de 1 a 3 columnas', () => {
    const rng = mulberry32(7)
    for (let i = 0; i < 20; i++) {
      const m = randomDrill(rng)
      const gaps = (m.rows[0].match(/\./g) ?? []).length
      expect(gaps).toBeGreaterThanOrEqual(1)
      expect(gaps).toBeLessThanOrEqual(3)
    }
  })
})
