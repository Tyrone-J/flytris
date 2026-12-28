// Motor de Tetris sin React, extraído de un juego anterior de Jhinta con jdkrx (https://github.com/jdkrx).
// Añade tick() con gravedad y lock delay, callbacks y observaciones para el agente.

export const BOARD_COLS = 10
export const BOARD_ROWS = 20
export const HIDDEN_ROWS = 20
export const TOTAL_ROWS = BOARD_ROWS + HIDDEN_ROWS

const SPAWN = 0, RIGHT = 1, T180 = 2, LEFT = 3

export const PIECE_KEYS = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'] as const
export type PieceKey = (typeof PIECE_KEYS)[number]

export const PIECE_COLORS: Record<string, string> = {
  I: '#01c4ff', J: '#1E50FF', L: '#FF8C00',
  O: '#FFD700', S: '#03ff02', T: '#A020F0', Z: '#FF2020',
}

export const ROTATIONS: Record<string, Record<number, number[][]>> = {
  I: {
    0: [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]],
    1: [[0,0,1,0],[0,0,1,0],[0,0,1,0],[0,0,1,0]],
    2: [[0,0,0,0],[0,0,0,0],[1,1,1,1],[0,0,0,0]],
    3: [[0,1,0,0],[0,1,0,0],[0,1,0,0],[0,1,0,0]],
  },
  J: {
    0: [[2,0,0,0],[2,2,2,0],[0,0,0,0],[0,0,0,0]],
    1: [[0,2,2,0],[0,2,0,0],[0,2,0,0],[0,0,0,0]],
    2: [[0,0,0,0],[2,2,2,0],[0,0,2,0],[0,0,0,0]],
    3: [[0,2,0,0],[0,2,0,0],[2,2,0,0],[0,0,0,0]],
  },
  L: {
    0: [[0,0,3,0],[3,3,3,0],[0,0,0,0],[0,0,0,0]],
    1: [[0,3,0,0],[0,3,0,0],[0,3,3,0],[0,0,0,0]],
    2: [[0,0,0,0],[3,3,3,0],[3,0,0,0],[0,0,0,0]],
    3: [[3,3,0,0],[0,3,0,0],[0,3,0,0],[0,0,0,0]],
  },
  O: {
    0: [[0,4,4,0],[0,4,4,0],[0,0,0,0],[0,0,0,0]],
    1: [[0,4,4,0],[0,4,4,0],[0,0,0,0],[0,0,0,0]],
    2: [[0,4,4,0],[0,4,4,0],[0,0,0,0],[0,0,0,0]],
    3: [[0,4,4,0],[0,4,4,0],[0,0,0,0],[0,0,0,0]],
  },
  S: {
    0: [[0,5,5,0],[5,5,0,0],[0,0,0,0],[0,0,0,0]],
    1: [[0,5,0,0],[0,5,5,0],[0,0,5,0],[0,0,0,0]],
    2: [[0,0,0,0],[0,5,5,0],[5,5,0,0],[0,0,0,0]],
    3: [[5,0,0,0],[5,5,0,0],[0,5,0,0],[0,0,0,0]],
  },
  T: {
    0: [[0,6,0,0],[6,6,6,0],[0,0,0,0],[0,0,0,0]],
    1: [[0,6,0,0],[0,6,6,0],[0,6,0,0],[0,0,0,0]],
    2: [[0,0,0,0],[6,6,6,0],[0,6,0,0],[0,0,0,0]],
    3: [[0,6,0,0],[6,6,0,0],[0,6,0,0],[0,0,0,0]],
  },
  Z: {
    0: [[7,7,0,0],[0,7,7,0],[0,0,0,0],[0,0,0,0]],
    1: [[0,0,7,0],[0,7,7,0],[0,7,0,0],[0,0,0,0]],
    2: [[0,0,0,0],[7,7,0,0],[0,7,7,0],[0,0,0,0]],
    3: [[0,7,0,0],[7,7,0,0],[7,0,0,0],[0,0,0,0]],
  },
}

// SRS kick tables
const SRS_DEFAULT: Record<string, number[]> = {
  [`${SPAWN}-${RIGHT}`]: [-1,0], [`${RIGHT}-${SPAWN}`]: [1,0],
  [`${RIGHT}-${T180}`]: [1,0],  [`${T180}-${RIGHT}`]: [-1,0],
  [`${T180}-${LEFT}`]:  [1,0],  [`${LEFT}-${T180}`]:  [-1,0],
  [`${LEFT}-${SPAWN}`]: [-1,0], [`${SPAWN}-${LEFT}`]: [1,0],
}
const SRS_ATTEMPT: Record<number, Record<string, number[]>> = {
  2: SRS_DEFAULT,
  3: {
    [`${SPAWN}-${RIGHT}`]:[-1,1], [`${RIGHT}-${SPAWN}`]:[1,-1],
    [`${RIGHT}-${T180}`]:[1,-1],  [`${T180}-${RIGHT}`]:[-1,1],
    [`${T180}-${LEFT}`]:[1,1],    [`${LEFT}-${T180}`]:[-1,-1],
    [`${LEFT}-${SPAWN}`]:[-1,-1], [`${SPAWN}-${LEFT}`]:[1,1],
  },
  4: {
    [`${SPAWN}-${RIGHT}`]:[0,-2], [`${RIGHT}-${SPAWN}`]:[0,2],
    [`${RIGHT}-${T180}`]:[0,2],   [`${T180}-${RIGHT}`]:[0,-2],
    [`${T180}-${LEFT}`]:[0,-2],   [`${LEFT}-${T180}`]:[0,2],
    [`${LEFT}-${SPAWN}`]:[0,2],   [`${SPAWN}-${LEFT}`]:[0,-2],
  },
  5: {
    [`${SPAWN}-${RIGHT}`]:[-1,-2], [`${RIGHT}-${SPAWN}`]:[1,2],
    [`${RIGHT}-${T180}`]:[1,2],    [`${T180}-${RIGHT}`]:[-1,-2],
    [`${T180}-${LEFT}`]:[1,-2],    [`${LEFT}-${T180}`]:[-1,2],
    [`${LEFT}-${SPAWN}`]:[-1,2],   [`${SPAWN}-${LEFT}`]:[1,-2],
  },
}
const SRS_I: Record<number, Record<string, number[]>> = {
  2: {
    [`${SPAWN}-${RIGHT}`]:[-2,0], [`${RIGHT}-${SPAWN}`]:[2,0],
    [`${RIGHT}-${T180}`]:[-1,0],  [`${T180}-${RIGHT}`]:[1,0],
    [`${T180}-${LEFT}`]:[2,0],    [`${LEFT}-${T180}`]:[-2,0],
    [`${LEFT}-${SPAWN}`]:[1,0],   [`${SPAWN}-${LEFT}`]:[-1,0],
  },
  3: {
    [`${SPAWN}-${RIGHT}`]:[1,0],  [`${RIGHT}-${SPAWN}`]:[-1,0],
    [`${RIGHT}-${T180}`]:[2,0],   [`${T180}-${RIGHT}`]:[-2,0],
    [`${T180}-${LEFT}`]:[-1,0],   [`${LEFT}-${T180}`]:[1,0],
    [`${LEFT}-${SPAWN}`]:[-2,0],  [`${SPAWN}-${LEFT}`]:[2,0],
  },
  4: {
    [`${SPAWN}-${RIGHT}`]:[-2,-1],[`${RIGHT}-${SPAWN}`]:[2,1],
    [`${RIGHT}-${T180}`]:[-1,2],  [`${T180}-${RIGHT}`]:[1,-2],
    [`${T180}-${LEFT}`]:[2,1],    [`${LEFT}-${T180}`]:[-2,-1],
    [`${LEFT}-${SPAWN}`]:[1,-2],  [`${SPAWN}-${LEFT}`]:[-1,2],
  },
  5: {
    [`${SPAWN}-${RIGHT}`]:[1,2],  [`${RIGHT}-${SPAWN}`]:[-1,-2],
    [`${RIGHT}-${T180}`]:[2,-1],  [`${T180}-${RIGHT}`]:[-2,1],
    [`${T180}-${LEFT}`]:[-1,-2],  [`${LEFT}-${T180}`]:[1,2],
    [`${LEFT}-${SPAWN}`]:[-2,1],  [`${SPAWN}-${LEFT}`]:[2,-1],
  },
}

// SRS+ 180° kick tables
const SRS_180: Record<number, Record<string, number[]>> = {
  2: { '0-2': [0,1],  '1-3': [1,0],  '2-0': [0,-1], '3-1': [-1,0] },
  3: { '0-2': [1,1],  '1-3': [1,2],  '2-0': [-1,-1],'3-1': [-1,2] },
  4: { '0-2': [-1,1], '1-3': [1,1],  '2-0': [1,-1], '3-1': [-1,1] },
  5: { '0-2': [1,0],  '1-3': [0,2],  '2-0': [-1,0], '3-1': [0,2] },
  6: { '0-2': [-1,0], '1-3': [0,1],  '2-0': [1,0],  '3-1': [0,1] },
}
const SRS_180_I: Record<number, Record<string, number[]>> = {
  2: { '0-2': [0,1],  '1-3': [1,0],  '2-0': [0,-1], '3-1': [-1,0] },
}

// ─── Acciones (botones del control) ──────────────────────────────────────────
export const ACTIONS = ['left', 'right', 'rotateCW', 'rotateCCW', 'softDrop', 'hardDrop', 'none'] as const
export type Action = (typeof ACTIONS)[number]

// ─── RNG con semilla (mulberry32) para episodios reproducibles ───────────────
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeBoard(): number[][] {
  return Array.from({ length: TOTAL_ROWS }, () => Array(BOARD_COLS).fill(0))
}

function generateBag(rng: () => number): string[] {
  const bag = ['I','J','L','O','S','T','Z']
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]]
  }
  return bag
}

export interface EngineOptions {
  gravityMs?: number
  lockDelayMs?: number
  lockResetsMax?: number
  rng?: () => number
}

export interface EngineEvents {
  onLinesCleared?: (n: number) => void
  onLock?: (cleared: number) => void
  onGameOver?: () => void
}

export interface Observation {
  /** Tablero visible 20×10 (fila 0 = arriba), 0 vacío, 1-7 tipo de pieza. */
  board: Uint8Array
  /** Celdas de la pieza activa en coordenadas visibles (pueden ser negativas si está oculta). */
  pieceCells: [number, number][]
  piece: string
  next: string
  /** Fila visible de la esquina superior de la matriz de la pieza y de su sombra. */
  pieceY: number
  ghostY: number
}

export class TetrisEngine {
  board!: number[][]
  bag1!: string[]
  bag2!: string[]
  bag3!: string[]
  piece!: { s: string; x: number; y: number; r: number; matrix: number[][] }
  holdPiece!: string | null
  canHold!: boolean
  lines!: number
  piecesPlaced!: number
  gameOver!: boolean
  dirty!: boolean
  started!: boolean

  gravityMs: number
  lockDelayMs: number
  lockResetsMax: number
  events: EngineEvents = {}

  private rng: () => number
  private gravityAcc = 0
  private lockTimer = 0
  private lockResets = 0

  constructor(opts: EngineOptions = {}) {
    this.gravityMs = opts.gravityMs ?? 1000
    this.lockDelayMs = opts.lockDelayMs ?? 500
    this.lockResetsMax = opts.lockResetsMax ?? 15
    this.rng = opts.rng ?? Math.random
    this.reset()
  }

  reset() {
    this.board = makeBoard()
    this.bag1 = generateBag(this.rng)
    this.bag2 = generateBag(this.rng)
    this.bag3 = generateBag(this.rng)
    this.holdPiece = null
    this.canHold = true
    this.lines = 0
    this.piecesPlaced = 0
    this.gameOver = false
    this.dirty = true
    this.started = true
    this.gravityAcc = 0
    this.lockTimer = 0
    this.lockResets = 0
    this.piece = this._spawnPiece(this.bag1.shift()!)
    this._refillBags()
  }

  _refillBags() {
    if (this.bag1.length === 0) {
      this.bag1 = this.bag2
      this.bag2 = this.bag3
      this.bag3 = generateBag(this.rng)
    }
  }

  _spawnPiece(s: string) {
    const startY = s === 'I' ? 17 : 18
    return { s, x: 3, y: startY, r: SPAWN, matrix: ROTATIONS[s][SPAWN] }
  }

  _canPlace(matrix: number[][], x: number, y: number): boolean {
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if (matrix[i][j] !== 0) {
          const br = y + i, bc = x + j
          if (bc < 0 || bc >= BOARD_COLS || br >= TOTAL_ROWS) return false
          if (br >= 0 && this.board[br][bc] !== 0) return false
        }
      }
    }
    return true
  }

  _placePiece(): number {
    const { matrix, x, y } = this.piece
    let fullyHidden = true
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if (matrix[i][j] !== 0) {
          const br = y + i, bc = x + j
          if (br >= HIDDEN_ROWS) fullyHidden = false
          if (br >= 0 && br < TOTAL_ROWS) this.board[br][bc] = matrix[i][j]
        }
      }
    }
    if (fullyHidden) {
      this.gameOver = true
      return 0
    }
    this.piecesPlaced++
    this.dirty = true
    return this._clearLines()
  }

  _clearLines(): number {
    let cleared = 0
    for (let i = TOTAL_ROWS - 1; i >= 0; i--) {
      let full = true
      for (let j = 0; j < BOARD_COLS; j++) {
        if (this.board[i][j] === 0) { full = false; break }
      }
      if (full) {
        this.board.splice(i, 1)
        this.board.unshift(Array(BOARD_COLS).fill(0))
        cleared++
        i++
      }
    }
    this.lines += cleared
    return cleared
  }

  _nextPiece() {
    const s = this.bag1.shift()!
    this._refillBags()
    this.piece = this._spawnPiece(s)
    this.canHold = true
    if (!this._canPlace(this.piece.matrix, this.piece.x, this.piece.y)) {
      this.gameOver = true
    }
    this.dirty = true
  }

  _ghostY(): number {
    let gy = this.piece.y
    while (this._canPlace(this.piece.matrix, this.piece.x, gy + 1)) gy++
    return gy
  }

  private isGrounded(): boolean {
    return !this._canPlace(this.piece.matrix, this.piece.x, this.piece.y + 1)
  }

  /** Tras un movimiento o rotación exitosos, reinicia el lock delay (con límite por pieza). */
  private resetLockIfGrounded() {
    if (this.isGrounded() && this.lockResets < this.lockResetsMax) {
      this.lockTimer = 0
      this.lockResets++
    }
  }

  /** Coloca la pieza, limpia líneas, lanza eventos y spawnea la siguiente. Devuelve líneas limpiadas. */
  lock(): number {
    if (this.gameOver) return 0
    const cleared = this._placePiece()
    if (!this.gameOver) this._nextPiece()
    this.gravityAcc = 0
    this.lockTimer = 0
    this.lockResets = 0
    if (cleared > 0) this.events.onLinesCleared?.(cleared)
    this.events.onLock?.(cleared)
    if (this.gameOver) this.events.onGameOver?.()
    return cleared
  }

  /** Avanza el tiempo del juego: gravedad y lock delay. */
  tick(dtMs: number) {
    if (this.gameOver) return
    this.gravityAcc += dtMs
    while (this.gravityAcc >= this.gravityMs) {
      this.gravityAcc -= this.gravityMs
      this.moveDown()
    }
    if (this.isGrounded()) {
      this.lockTimer += dtMs
      if (this.lockTimer >= this.lockDelayMs) this.lock()
    } else {
      this.lockTimer = 0
    }
  }

  moveLeft(): boolean {
    if (this._canPlace(this.piece.matrix, this.piece.x - 1, this.piece.y)) {
      this.piece.x--; this.dirty = true; this.resetLockIfGrounded(); return true
    }
    return false
  }
  moveRight(): boolean {
    if (this._canPlace(this.piece.matrix, this.piece.x + 1, this.piece.y)) {
      this.piece.x++; this.dirty = true; this.resetLockIfGrounded(); return true
    }
    return false
  }
  moveDown(): boolean {
    if (this._canPlace(this.piece.matrix, this.piece.x, this.piece.y + 1)) {
      this.piece.y++; this.dirty = true; return true
    }
    return false
  }
  softDropStep(): boolean {
    return this.moveDown()
  }
  hardDrop(): number {
    this.piece.y = this._ghostY()
    this.dirty = true
    return this.lock()
  }

  _getSRS(attempt: number, pieceType: string, from: number, to: number): number[] {
    const table = pieceType === 'I' ? SRS_I : SRS_ATTEMPT
    return table[attempt]?.[`${from}-${to}`] || []
  }

  rotate(dir: 1 | -1): boolean {
    const prevR = this.piece.r
    const newR = (prevR + dir + 4) % 4
    const newMatrix = ROTATIONS[this.piece.s][newR]
    const prevX = this.piece.x, prevY = this.piece.y

    if (this._canPlace(newMatrix, prevX, prevY)) {
      this.piece.r = newR; this.piece.matrix = newMatrix; this.dirty = true
      this.resetLockIfGrounded(); return true
    }
    for (let attempt = 2; attempt <= 5; attempt++) {
      const [dx, dy] = this._getSRS(attempt, this.piece.s, prevR, newR)
      if (dx === undefined) continue
      const nx = prevX + dx, ny = prevY - dy
      if (this._canPlace(newMatrix, nx, ny)) {
        this.piece.r = newR; this.piece.matrix = newMatrix
        this.piece.x = nx; this.piece.y = ny; this.dirty = true
        this.resetLockIfGrounded(); return true
      }
    }
    return false
  }

  rotate180(): boolean {
    const prevR = this.piece.r
    const newR = (prevR + 2) % 4
    const newMatrix = ROTATIONS[this.piece.s][newR]
    const prevX = this.piece.x, prevY = this.piece.y
    if (this._canPlace(newMatrix, prevX, prevY)) {
      this.piece.r = newR; this.piece.matrix = newMatrix; this.dirty = true
      this.resetLockIfGrounded(); return true
    }
    const maxAttempts = this.piece.s === 'I' ? 2 : 6
    const table = this.piece.s === 'I' ? SRS_180_I : SRS_180
    for (let attempt = 2; attempt <= maxAttempts; attempt++) {
      const offsets = table[attempt]?.[`${prevR}-${newR}`]
      if (!offsets) continue
      const [dx, dy] = offsets
      const nx = prevX + dx, ny = prevY - dy
      if (this._canPlace(newMatrix, nx, ny)) {
        this.piece.r = newR; this.piece.matrix = newMatrix
        this.piece.x = nx; this.piece.y = ny; this.dirty = true
        this.resetLockIfGrounded(); return true
      }
    }
    return false
  }

  hold() {
    if (!this.canHold) return
    if (this.holdPiece === null) {
      this.holdPiece = this.piece.s
      this._nextPiece()
    } else {
      const tmp = this.holdPiece
      this.holdPiece = this.piece.s
      this.piece = this._spawnPiece(tmp)
    }
    this.canHold = false
    this.lockTimer = 0
    this.lockResets = 0
    this.dirty = true
  }

  getNextQueue(): string[] {
    const out: string[] = []
    for (const s of this.bag1) { if (out.length >= 5) break; out.push(s) }
    for (const s of this.bag2) { if (out.length >= 5) break; out.push(s) }
    return out
  }

  /** Ejecuta una acción del control. Devuelve líneas limpiadas (solo hardDrop puede limpiar). */
  applyAction(a: Action): number {
    if (this.gameOver) return 0
    switch (a) {
      case 'left': this.moveLeft(); return 0
      case 'right': this.moveRight(); return 0
      case 'rotateCW': this.rotate(1); return 0
      case 'rotateCCW': this.rotate(-1); return 0
      case 'softDrop': this.softDropStep(); return 0
      case 'hardDrop': return this.hardDrop()
      case 'none': return 0
    }
  }

  getObservation(): Observation {
    const board = new Uint8Array(BOARD_ROWS * BOARD_COLS)
    for (let r = 0; r < BOARD_ROWS; r++) {
      const row = this.board[r + HIDDEN_ROWS]
      for (let c = 0; c < BOARD_COLS; c++) board[r * BOARD_COLS + c] = row[c]
    }
    const { matrix, x, y, s } = this.piece
    const pieceCells: [number, number][] = []
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++)
        if (matrix[i][j] !== 0) pieceCells.push([y + i - HIDDEN_ROWS, x + j])
    return { board, pieceCells, piece: s, next: this.bag1[0], pieceY: y - HIDDEN_ROWS, ghostY: this._ghostY() - HIDDEN_ROWS }
  }
}
