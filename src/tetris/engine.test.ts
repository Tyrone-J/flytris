import { describe, expect, it } from 'vitest'
import { BOARD_COLS, HIDDEN_ROWS, TOTAL_ROWS, TetrisEngine, mulberry32 } from './engine'

function fillRow(e: TetrisEngine, row: number, gapCol: number | null) {
  for (let c = 0; c < BOARD_COLS; c++) e.board[row][c] = c === gapCol ? 0 : 8
}

/** Deja una pieza I vertical lista para caer en la columna `col`. */
function setVerticalI(e: TetrisEngine, col: number) {
  e.piece = e._spawnPiece('I')
  e.rotate(1) // matriz vertical en la columna 2 de la 4×4
  e.piece.x = col - 2
}

describe('TetrisEngine', () => {
  it('limpia 1 a 4 líneas y lo notifica', () => {
    for (let n = 1; n <= 4; n++) {
      const e = new TetrisEngine({ rng: mulberry32(n) })
      const events: number[] = []
      e.events.onLinesCleared = (k) => events.push(k)
      for (let i = 0; i < n; i++) fillRow(e, TOTAL_ROWS - 1 - i, 0)
      setVerticalI(e, 0)
      expect(e.hardDrop()).toBe(n)
      expect(e.lines).toBe(n)
      expect(events).toEqual([n])
    }
  })

  it('bolsa 7: las primeras 7 piezas son todas distintas', () => {
    const e = new TetrisEngine({ rng: mulberry32(42) })
    const seen = new Set<string>([e.piece.s, ...e.bag1])
    expect(seen.size).toBe(7)
  })

  it('tick aplica gravedad y bloquea tras el lock delay', () => {
    const e = new TetrisEngine({ gravityMs: 100, lockDelayMs: 200, rng: mulberry32(1) })
    let locks = 0
    e.events.onLock = () => locks++
    const y0 = e.piece.y
    e.tick(100)
    expect(e.piece.y).toBe(y0 + 1)
    for (let i = 0; i < 100 && locks === 0; i++) e.tick(50)
    expect(locks).toBe(1)
    expect(e.piecesPlaced).toBe(1)
  })

  it('game over cuando no cabe la siguiente pieza', () => {
    const e = new TetrisEngine({ rng: mulberry32(3) })
    let over = false
    e.events.onGameOver = () => { over = true }
    for (let r = HIDDEN_ROWS - 3; r < TOTAL_ROWS; r++) fillRow(e, r, 9)
    e.hardDrop()
    expect(e.gameOver).toBe(true)
    expect(over).toBe(true)
  })

  it('getObservation devuelve el tablero visible y las celdas de la pieza', () => {
    const e = new TetrisEngine({ rng: mulberry32(5) })
    fillRow(e, TOTAL_ROWS - 1, 4)
    const obs = e.getObservation()
    expect(obs.board.length).toBe(200)
    expect(obs.board[19 * BOARD_COLS + 4]).toBe(0)
    expect(obs.board[19 * BOARD_COLS + 5]).toBe(8)
    expect(obs.pieceCells.length).toBe(4)
  })
})
