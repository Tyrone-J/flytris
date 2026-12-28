// Mapas de entrenamiento: tableros preparados (bloques grises) con los que la mosca practica.
// Cada mapa son las filas del fondo del tablero, de arriba abajo; '#' = bloque, '.' = hueco.

import { BOARD_COLS, TOTAL_ROWS, type TetrisEngine } from '../tetris/engine'

export interface DrillMap {
  name: string
  rows: string[]
}

export const DRILL_MAPS: DrillMap[] = [
  { name: 'Single gap', rows: ['####.#####'] },
  { name: 'Two rows, gap of 2', rows: ['####..####', '####..####'] },
  { name: 'Deep well (I piece)', rows: ['#########.', '#########.', '#########.', '#########.'] },
  { name: 'Left well', rows: ['.#########', '.#########', '.#########'] },
  { name: 'Stairs', rows: ['......####', '....######', '..########'] },
  { name: 'T slot', rows: ['####.#####', '###...####'] },
  { name: 'S/Z ledge', rows: ['#####..###', '####..####'] },
  { name: 'Two gaps', rows: ['###.###.##'] },
  { name: 'L corner', rows: ['########..', '#########.'] },
  { name: 'Tall walls', rows: ['##......##', '##......##', '##......##'] },
  { name: 'Checker mess', rows: ['#.#.#.#.#.', '.#.#.#.#.#'] },
  { name: 'Almost full ×3', rows: ['#########.', '########.#', '#######.##'] },
]

/** Índice especial: mapa aleatorio (1-4 filas con un hueco de 1-3 columnas). */
export const RANDOM_DRILL = -1

export function randomDrill(rng: () => number): DrillMap {
  const rows = 1 + Math.floor(rng() * 4)
  const gapW = 1 + Math.floor(rng() * 3)
  const gapC = Math.floor(rng() * (BOARD_COLS - gapW + 1))
  const row = Array.from({ length: BOARD_COLS }, (_, c) => (c >= gapC && c < gapC + gapW ? '.' : '#')).join('')
  return { name: 'Random', rows: Array(rows).fill(row) }
}

/** Escribe el mapa en el fondo del tablero (valor 8 = bloque gris). */
export function applyDrill(engine: TetrisEngine, map: DrillMap) {
  const n = map.rows.length
  for (let i = 0; i < n; i++) {
    const row = engine.board[TOTAL_ROWS - n + i]
    const spec = map.rows[i].padEnd(BOARD_COLS, '.')
    for (let c = 0; c < BOARD_COLS; c++) row[c] = spec[c] === '#' ? 8 : 0
  }
  engine.dirty = true
}
