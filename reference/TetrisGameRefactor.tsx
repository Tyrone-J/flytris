import { useState, useEffect, useRef, useCallback } from 'react'
import styles from './TetrisGameRefactor.module.css'

// ─── Constants ────────────────────────────────────────────────────────────────
const BOARD_COLS = 10
const BOARD_ROWS = 20
const HIDDEN_ROWS = 20
const VISIBLE_HIDDEN_ROWS = 3
const TOTAL_ROWS = BOARD_ROWS + HIDDEN_ROWS
const BLOCK = 30
const NEXT_BLOCK = 20
const HOLD_BLOCK = 30
const TARGET_LINES = 40
const GRAVITY_MS = 1000
const LOCK_DELAY_MS = 500   // ms antes de que la pieza se bloquee al tocar el suelo
const LOCK_RESETS_MAX = 15  // máximo de resets del lock delay por pieza

const SPAWN = 0, RIGHT = 1, T180 = 2, LEFT = 3

// Hoisted constants — avoid allocating in hot paths
const PIECE_KEYS = ['I','J','L','O','S','T','Z'] as const
const HOLD_ADJUST_X: Record<string,number> = { I:0, J:15, L:15, O:15, S:15, T:15, Z:15 }
const HOLD_ADJUST_Y: Record<string,number> = { I:30, J:15, L:15, O:15, S:15, T:15, Z:15 }

// ─── Piece definitions ────────────────────────────────────────────────────────
const PIECES: Record<string, number[][]> = {
  I: [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]],
  J: [[2,0,0,0],[2,2,2,0],[0,0,0,0],[0,0,0,0]],
  L: [[0,0,3,0],[3,3,3,0],[0,0,0,0],[0,0,0,0]],
  O: [[0,4,4,0],[0,4,4,0],[0,0,0,0],[0,0,0,0]],
  S: [[0,5,5,0],[5,5,0,0],[0,0,0,0],[0,0,0,0]],
  T: [[0,6,0,0],[6,6,6,0],[0,0,0,0],[0,0,0,0]],
  Z: [[7,7,0,0],[0,7,7,0],[0,0,0,0],[0,0,0,0]],
}

const ROTATIONS: Record<string, Record<number, number[][]>> = {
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

// ─── Piece colors (neon) ──────────────────────────────────────────────────────
const PIECE_COLORS: Record<string, string> = {
  I: '#01c4ff', J: '#1E50FF', L: '#FF8C00',
  O: '#FFD700', S: '#03ff02', T: '#A020F0', Z: '#FF2020',
}

// Next-piece preview shapes (smaller)
const NEXT_SHAPES: Record<string, number[][]> = {
  I: [[1,1,1,1]],
  J: [[2,0,0],[2,2,2]],
  L: [[0,0,3],[3,3,3]],
  O: [[4,4],[4,4]],
  S: [[0,5,5],[5,5,0]],
  T: [[0,6,0],[6,6,6]],
  Z: [[7,7,0],[0,7,7]],
}

// ─── Board helpers ────────────────────────────────────────────────────────────
function makeBoard(): number[][] {
  return Array.from({ length: TOTAL_ROWS }, () => Array(BOARD_COLS).fill(0))
}

function generateBag(): string[] {
  const bag = ['I','J','L','O','S','T','Z']
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]]
  }
  return bag
}

// ─── Default settings ─────────────────────────────────────────────────────────
const DEFAULT_SETTINGS = {
  arr: 1, das: 80, sdf: 40, infiniteSd: false, infiniteArr: true, striderMode: false,
  fps: 'vsync' as string | number,
  ghostOpacity: 28, gridOpacity: 10,
  moveLeft: 'ArrowLeft', moveRight: 'ArrowRight',
  hardDrop: ' ', softDrop: 'ArrowDown',
  rotateCW: 'ArrowUp', rotateCCW: 'z',
  rotate180: 'a', hold: 'c', reset: 'r',
}
type Settings = typeof DEFAULT_SETTINGS

function loadSettings(): Settings {
  try {
    const s = localStorage.getItem('tml-tetris-settings')
    if (s) return { ...DEFAULT_SETTINGS, ...JSON.parse(s) }
  } catch {}
  return { ...DEFAULT_SETTINGS }
}
function saveSettings(s: Settings) {
  localStorage.setItem('tml-tetris-settings', JSON.stringify(s))
}

// ─── toMMSS helper ─────────────────────────────────────────────────────────────
function toMMSS(ms: number): string {
  const totalMs = Math.floor(ms)
  const minutes = Math.floor(totalMs / 60000)
  const seconds = Math.floor((totalMs % 60000) / 1000)
  const centis = Math.floor((totalMs % 1000) / 10)
  return `${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}:${String(centis).padStart(2,'0')}`
}

// ─── KEY DISPLAY ──────────────────────────────────────────────────────────────
function keyDisplay(k: string): string {
  const map: Record<string, string> = {
    ' ': 'SPACE', 'ArrowLeft': '←', 'ArrowRight': '→',
    'ArrowUp': '↑', 'ArrowDown': '↓',
    'Shift': 'SHIFT', 'Control': 'CTRL', 'Alt': 'ALT',
  }
  return map[k] || k.toUpperCase()
}

// ─── Game engine class ────────────────────────────────────────────────────────
class TetrisEngine {
  board: number[][]
  bag1: string[]
  bag2: string[]
  bag3: string[]
  piece: { s: string; x: number; y: number; r: number; matrix: number[][] }
  holdPiece: string | null
  canHold: boolean
  lines: number
  piecesPlaced: number
  gameOver: boolean
  dirty: boolean
  started: boolean

  constructor() {
    this.board = makeBoard()
    this.bag1 = generateBag()
    this.bag2 = generateBag()
    this.bag3 = generateBag()
    this.holdPiece = null
    this.canHold = true
    this.lines = 0
    this.piecesPlaced = 0
    this.gameOver = false
    this.dirty = true
    this.started = false
    this.piece = this._spawnPiece(this.bag1.shift()!)
    this._refillBags()
  }

  _refillBags() {
    if (this.bag1.length === 0) {
      this.bag1 = this.bag2
      this.bag2 = this.bag3
      this.bag3 = generateBag()
    }
  }

  _spawnPiece(s: string) {
    // Spawns in vanish zone (rows 18/19 usually)
    // Most pieces spawn at row 18, I piece at 17 so it's lower.
    // For simplicity, we can spawn all at y: 18.
    const startY = s === 'I' ? 17 : 18;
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

  _placePiece() {
    const { matrix, x, y, s } = this.piece
    // Lock out condition: piece locked entirely in the hidden rows
    let fullyHidden = true
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if (matrix[i][j] !== 0) {
          const br = y + i, bc = x + j
          if (br >= HIDDEN_ROWS) fullyHidden = false
          if (br >= 0 && br < TOTAL_ROWS) {
            this.board[br][bc] = matrix[i][j]
          }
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
        i++ // recheck same row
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

  moveLeft() {
    if (this._canPlace(this.piece.matrix, this.piece.x - 1, this.piece.y)) {
      this.piece.x--; this.dirty = true;
    }
  }
  moveRight() {
    if (this._canPlace(this.piece.matrix, this.piece.x + 1, this.piece.y)) {
      this.piece.x++; this.dirty = true;
    }
  }
  moveDown(): boolean {
    if (this._canPlace(this.piece.matrix, this.piece.x, this.piece.y + 1)) {
      this.piece.y++; this.dirty = true; return true
    }
    return false
  }
  hardDrop() {
    this.piece.y = this._ghostY()
    this.dirty = true
    this._placePiece()
    this._nextPiece()
  }
  softDropStep(): boolean {
    return this.moveDown()
  }
  instantDrop() {
    const gy = this._ghostY()
    if (this.piece.y !== gy) {
      this.piece.y = gy
      this.dirty = true
    }
  }

  _getSRS(attempt: number, pieceType: string, from: number, to: number): number[] {
    const key = `${from}-${to}`
    const table = pieceType === 'I' ? SRS_I : SRS_ATTEMPT
    return table[attempt]?.[key] || []
  }

  rotate(dir: 1 | -1) {
    const prevR = this.piece.r
    const newR = ((prevR + dir + 4) % 4) as 0|1|2|3
    const newMatrix = ROTATIONS[this.piece.s][newR]
    const prevX = this.piece.x
    const prevY = this.piece.y

    if (this._canPlace(newMatrix, prevX, prevY)) {
      this.piece.r = newR; this.piece.matrix = newMatrix; this.dirty = true; return
    }
    for (let attempt = 2; attempt <= 5; attempt++) {
      const [dx, dy] = this._getSRS(attempt, this.piece.s, prevR, newR)
      if (dx === undefined) continue
      const nx = prevX + dx, ny = prevY - dy
      if (this._canPlace(newMatrix, nx, ny)) {
        this.piece.r = newR; this.piece.matrix = newMatrix
        this.piece.x = nx; this.piece.y = ny; this.dirty = true; return
      }
    }
  }

  rotate180() {
    const prevR = this.piece.r
    const newR = ((prevR + 2) % 4) as 0|1|2|3
    const newMatrix = ROTATIONS[this.piece.s][newR]
    const prevX = this.piece.x
    const prevY = this.piece.y
    // Attempt 1: no offset
    if (this._canPlace(newMatrix, prevX, prevY)) {
      this.piece.r = newR; this.piece.matrix = newMatrix; this.dirty = true; return
    }
    // SRS+ 180 kick attempts
    const maxAttempts = this.piece.s === 'I' ? 2 : 6
    const table = this.piece.s === 'I' ? SRS_180_I : SRS_180
    for (let attempt = 2; attempt <= maxAttempts; attempt++) {
      const key = `${prevR}-${newR}`
      const offsets = table[attempt]?.[key]
      if (!offsets) continue
      const [dx, dy] = offsets
      const nx = prevX + dx, ny = prevY - dy
      if (this._canPlace(newMatrix, nx, ny)) {
        this.piece.r = newR; this.piece.matrix = newMatrix
        this.piece.x = nx; this.piece.y = ny; this.dirty = true; return
      }
    }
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
    this.dirty = true
  }

  // Reusable array to avoid allocations every frame
  private _nextQueueBuf: string[] = []
  getNextQueue(): string[] {
    const buf = this._nextQueueBuf
    buf.length = 0
    
    // Si el juego no ha empezado (fase de countdown), la pieza actual se muestra como la primera "Next"
    if (!this.started) {
      buf.push(this.piece.s)
    }
    
    const b1 = this.bag1, b2 = this.bag2
    for (let i = 0; i < b1.length && buf.length < 5; i++) buf.push(b1[i])
    for (let i = 0; i < b2.length && buf.length < 5; i++) buf.push(b2[i])
    return buf
  }
}

// ─── React Component ──────────────────────────────────────────────────────────
interface TetrisGameProps {
  onClose: () => void
}

type Phase = 'countdown' | 'playing' | 'finished' | 'gameover'

// Hoisted outside component — no need to recreate on each render
const CONTROL_KEYS: Array<{ key: keyof Settings; label: string }> = [
  { key: 'moveLeft', label: 'Mover Izquierda' },
  { key: 'moveRight', label: 'Mover Derecha' },
  { key: 'hardDrop', label: 'Hard Drop' },
  { key: 'softDrop', label: 'Soft Drop' },
  { key: 'rotateCW', label: 'Rotar →' },
  { key: 'rotateCCW', label: 'Rotar ←' },
  { key: 'rotate180', label: 'Rotar 180°' },
  { key: 'hold', label: 'Hold' },
  { key: 'reset', label: 'Reiniciar' },
]

// Canvas Text Helper to eliminate DOM mutations
function updateCanvasText(
  canvas: HTMLCanvasElement | null,
  text: string,
  cacheRef: React.MutableRefObject<any>,
  cacheKey: string,
  color: string = '#fff'
) {
  if (!canvas || cacheRef.current[cacheKey] === text) return
  cacheRef.current[cacheKey] = text
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.font = 'bold 18px "Orbitron", sans-serif'
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  // Tabular nums equivalent for canvas
  ctx.fontVariantCaps = 'normal'
  if (color !== '#fff') {
    ctx.shadowColor = color
    ctx.shadowBlur = 12
  } else {
    ctx.shadowBlur = 0
  }
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1)
}

export default function TetrisGame({ onClose }: TetrisGameProps) {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('tetris:pause-background'))
    return () => { window.dispatchEvent(new CustomEvent('tetris:resume-background')) }
  }, [])
  const boardRef = useRef<HTMLCanvasElement>(null)
  const holdRef = useRef<HTMLCanvasElement>(null)
  const nextRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<TetrisEngine | null>(null)
  const imagesRef = useRef<Record<string, HTMLCanvasElement>>({})
  const imagesLoadedRef = useRef(false)
  const timerDisplayRef = useRef<HTMLCanvasElement>(null)
  const ppsDisplayRef = useRef<HTMLCanvasElement>(null)
  const tpsDisplayRef = useRef<HTMLCanvasElement>(null)
  
  // Previous text values to avoid redrawing canvas unnecessarily
  const textCacheRef = useRef({
    timer: '',
    pps: '',
    tps: '',
    lines: ''
  })

  const [phase, setPhase] = useState<Phase>('countdown')
  const phaseRef = useRef<Phase>('countdown')
  useEffect(() => { phaseRef.current = phase }, [phase])

  const [countdown, setCountdown] = useState(3)
  const linesDisplayRef = useRef<HTMLCanvasElement>(null)
  const linesRef = useRef(0)
  const [finalTime, setFinalTime] = useState('')
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [showSettings, setShowSettings] = useState(false)
  const [rebindKey, setRebindKey] = useState<keyof Settings | null>(null)
  const [localSettings, setLocalSettings] = useState<Settings>(loadSettings)

  // Timers
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const loopRef = useRef<number | null>(null)
  const logicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startTimeRef = useRef<number>(0)

  // Lock delay
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lockResetsRef = useRef(0)
  const lockCallbackRef = useRef<(() => void) | null>(null)
  const doLockRef = useRef<(() => void) | null>(null)

  // Input tracking for frame-based handling
  const inputStateRef = useRef({
    leftDir: false,
    rightDir: false,
    leftTime: 0,
    rightTime: 0,
    lastDir: null as 'left'|'right'|null,
    arrAcc: 0,
    dasComplete: false,
    sdDir: false,
    sdTime: 0,
    sdAcc: 0,
    gravityAcc: 0,
    lastTime: performance.now(),
  })

  // Key state
  const keysRef = useRef<Record<string, boolean>>({})
  const hdFiredRef = useRef(false)
  const rotCWFiredRef  = useRef(false)
  const rotCCWFiredRef = useRef(false)
  const rot180FiredRef = useRef(false)
  const holdFiredRef = useRef(false)
  // Stable ref to handleRestart so keyDown can call it before it is declared
  const handleRestartRef = useRef<(() => void) | null>(null)

  // Cached canvas 2D contexts — avoid getContext('2d') every frame
  const bctxRef = useRef<CanvasRenderingContext2D | null>(null)
  const hctxRef = useRef<CanvasRenderingContext2D | null>(null)
  const nctxRef = useRef<CanvasRenderingContext2D | null>(null)

  // Offscreen canvas for static grid lines — drawn once, composited each frame
  const gridCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const targetLineCanvasRef = useRef<HTMLCanvasElement | null>(null)

  // Settings ref — stays in sync with state, avoids loadSettings() in hot paths
  const settingsRef = useRef<Settings>(loadSettings())

  // FPS throttle — tracks last rendered frame timestamp
  const lastFrameRef = useRef<number>(0)
  
  // Real-time TPS counter refs
  const tpsFramesRef = useRef<number>(0)
  const tpsLastTimeRef = useRef<number>(0)

  // showSettings ref — avoids re-binding keyboard effect when settings panel toggles
  const showSettingsRef = useRef(false)

  // Load piece images
  useEffect(() => {
    const pieces = ['I','J','L','O','S','T','Z']
    let loaded = 0
    pieces.forEach(p => {
      const img = new Image()
      img.src = `/images/tetris_game/${p.toLowerCase()}.webp`
      img.onload = () => {
        const cache = document.createElement('canvas')
        cache.width = BLOCK
        cache.height = BLOCK
        cache.getContext('2d', { alpha: true })?.drawImage(img, 0, 0, BLOCK, BLOCK)
        imagesRef.current[p] = cache
        
        loaded++
        if (loaded === pieces.length) imagesLoadedRef.current = true
      }
    })
  }, [])

  // Pre-render static grid lines when opacity changes
  useEffect(() => {
    const gridCanvas = document.createElement('canvas')
    gridCanvas.width = BOARD_COLS * BLOCK
    gridCanvas.height = BOARD_ROWS * BLOCK
    const gctx = gridCanvas.getContext('2d')!
    const op = settings.gridOpacity / 100
    gctx.strokeStyle = `rgba(255,255,255,${op})`
    gctx.lineWidth = 0.5
    for (let r = 0; r <= BOARD_ROWS; r++) {
      gctx.beginPath(); gctx.moveTo(0, r * BLOCK); gctx.lineTo(BOARD_COLS * BLOCK, r * BLOCK); gctx.stroke()
    }
    for (let c = 0; c <= BOARD_COLS; c++) {
      gctx.beginPath(); gctx.moveTo(c * BLOCK, 0); gctx.lineTo(c * BLOCK, BOARD_ROWS * BLOCK); gctx.stroke()
    }
    gridCanvasRef.current = gridCanvas

    // Pre-render target goal line once
    const lineCanvas = document.createElement('canvas')
    lineCanvas.width = BOARD_COLS * BLOCK
    lineCanvas.height = 10 // Enough height for the line and glow
    const lctx = lineCanvas.getContext('2d')!
    lctx.strokeStyle = '#FFD700'
    lctx.lineWidth = 2
    lctx.setLineDash([8, 8])
    lctx.beginPath()
    lctx.moveTo(0, 5)
    lctx.lineTo(BOARD_COLS * BLOCK, 5)
    lctx.lineWidth = 4
    lctx.strokeStyle = 'rgba(255, 215, 0, 0.3)'
    lctx.stroke()
    lctx.lineWidth = 2
    lctx.strokeStyle = '#FFD700'
    lctx.stroke()
    targetLineCanvasRef.current = lineCanvas
  }, [settings.gridOpacity])

  // Initial engine creation on mount — so the game works on first open without
  // needing to press restart. handleRestart does the same thing but isn't
  // available yet when the component first mounts.
  useEffect(() => {
    // Cache canvas 2D contexts once
    if (boardRef.current) bctxRef.current = boardRef.current.getContext('2d')
    if (holdRef.current) hctxRef.current = holdRef.current.getContext('2d')
    if (nextRef.current) nctxRef.current = nextRef.current.getContext('2d')

    engineRef.current = new TetrisEngine()
    
    // Initial draw for text canvases
    updateCanvasText(timerDisplayRef.current, '00:00:00', textCacheRef, 'timer')
    updateCanvasText(ppsDisplayRef.current, '0.00', textCacheRef, 'pps')
    updateCanvasText(linesDisplayRef.current, '0', textCacheRef, 'lines', '#A020F0')
    
    // Reset TPS counters on mount
    tpsFramesRef.current = 0
    tpsLastTimeRef.current = performance.now()
    updateCanvasText(tpsDisplayRef.current, '0', textCacheRef, 'tps')

    // Logic Loop (Variable TPS based on FPS setting)
    let expectedNextTick = performance.now()
    
    const logicLoop = () => {
      const now = performance.now()
      const targetFps = settingsRef.current.fps
      
      if (targetFps !== 'vsync') {
        const tickRate = 1000 / (targetFps as number)
        if (processInputRef.current) processInputRef.current(now)
        
        tpsFramesRef.current++
        if (now - tpsLastTimeRef.current >= 1000) {
          updateCanvasText(tpsDisplayRef.current, String(tpsFramesRef.current), textCacheRef, 'tps')
          tpsFramesRef.current = 0
          tpsLastTimeRef.current = now
        }
        
        expectedNextTick += tickRate
        if (now > expectedNextTick + tickRate * 10) expectedNextTick = now
        const delay = Math.max(0, expectedNextTick - performance.now())
        logicTimerRef.current = setTimeout(logicLoop, delay)
      } else {
        // En VSync, el LogicLoop duerme y deja que el rAF maneje los inputs para sincronizarse
        expectedNextTick = performance.now()
        logicTimerRef.current = setTimeout(logicLoop, 50) // Poll para ver si cambió la config
      }
    }
    logicLoop()

    // rAF render loop — throttled by fps setting, vsync = native rate
    let lastClockUpdate = 0
    const tick = (timestamp: number) => {
      loopRef.current = requestAnimationFrame(tick)
      
      const targetFps = settingsRef.current.fps
      
      const updateClocks = () => {
        if (timestamp - lastClockUpdate < 33) return
        lastClockUpdate = timestamp
        if (startTimeRef.current !== 0 && engineRef.current && !engineRef.current.gameOver && engineRef.current.lines < TARGET_LINES) {
          const elapsed = Date.now() - startTimeRef.current
          const newTimer = toMMSS(elapsed)
          updateCanvasText(timerDisplayRef.current, newTimer, textCacheRef, 'timer')
          
          const secs = elapsed / 1000
          const pps = secs > 0 ? engineRef.current.piecesPlaced / secs : 0
          updateCanvasText(ppsDisplayRef.current, pps.toFixed(2), textCacheRef, 'pps')
        }
      }
      
      if (targetFps === 'vsync') {
        if (processInputRef.current) processInputRef.current(timestamp)
        tpsFramesRef.current++
        if (timestamp - tpsLastTimeRef.current >= 1000) {
          updateCanvasText(tpsDisplayRef.current, String(tpsFramesRef.current), textCacheRef, 'tps')
          tpsFramesRef.current = 0
          tpsLastTimeRef.current = timestamp
        }
      }
      
      // Dibujar visualmente lo más suave que permita la configuración
      if (targetFps === 'vsync') {
        if (engineRef.current?.dirty) {
          drawBoard()
          engineRef.current.dirty = false
        }
        updateClocks()
        return
      }
      
      const interval = 1000 / (targetFps as number)
      if (timestamp - lastFrameRef.current >= interval) {
        lastFrameRef.current = timestamp - ((timestamp - lastFrameRef.current) % interval)
        if (engineRef.current?.dirty) {
          drawBoard()
          engineRef.current.dirty = false
        }
        updateClocks()
      }
    }
    loopRef.current = requestAnimationFrame(tick)
    // Cleanup is handled by the unmount useEffect further below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ─── Drawing ──────────────────────────────────────────────────────────────
  const drawBlock = useCallback((ctx: CanvasRenderingContext2D, pieceId: number, px: number, py: number, size: number) => {
    const key = PIECE_KEYS[pieceId - 1]
    const img = imagesRef.current[key]
    if (img) {
      ctx.drawImage(img, px, py, size, size)
    } else {
      ctx.fillStyle = PIECE_COLORS[key] || '#fff'
      ctx.fillRect(px + 1, py + 1, size - 2, size - 2)
    }
  }, [])

  const drawBoard = useCallback(() => {
    const engine = engineRef.current
    if (!engine) return
    const boardCanvas = boardRef.current
    const holdCanvas = holdRef.current
    const nextCanvas = nextRef.current
    if (!boardCanvas || !holdCanvas || !nextCanvas) return

    // Use cached contexts (fall back to getContext if not cached yet)
    const bctx = bctxRef.current || (bctxRef.current = boardCanvas.getContext('2d'))
    const hctx = hctxRef.current || (hctxRef.current = holdCanvas.getContext('2d'))
    const nctx = nctxRef.current || (nctxRef.current = nextCanvas.getContext('2d'))
    if (!bctx || !hctx || !nctx) return

    // Clear
    bctx.clearRect(0, 0, boardCanvas.width, boardCanvas.height)
    hctx.clearRect(0, 0, holdCanvas.width, holdCanvas.height)
    nctx.clearRect(0, 0, nextCanvas.width, nextCanvas.height)

    // Grid lines — composite pre-rendered offscreen canvas (1 drawImage vs 35 strokes)
    if (gridCanvasRef.current) {
      bctx.drawImage(gridCanvasRef.current, 0, VISIBLE_HIDDEN_ROWS * BLOCK)
    }

    // Board cells
    for (let r = HIDDEN_ROWS - VISIBLE_HIDDEN_ROWS; r < TOTAL_ROWS; r++) {
      for (let c = 0; c < BOARD_COLS; c++) {
        const v = engine.board[r][c]
        if (v >= 1 && v <= 7) drawBlock(bctx, v, c * BLOCK, (r - (HIDDEN_ROWS - VISIBLE_HIDDEN_ROWS)) * BLOCK, BLOCK)
      }
    }

    // Target Goal Line (Sprint 40)
    const linesLeft = TARGET_LINES - engine.lines
    // Si quedan 20 o menos líneas, dibujamos la línea guía amarilla
    if (linesLeft > 0 && linesLeft <= BOARD_ROWS && phaseRef.current === 'playing') {
      const yPixel = (BOARD_ROWS - linesLeft + VISIBLE_HIDDEN_ROWS) * BLOCK
      if (targetLineCanvasRef.current) {
        bctx.drawImage(targetLineCanvasRef.current, 0, yPixel - 5)
      }
    }

    if (engine.started) {
      // Ghost piece
      const gy = engine._ghostY()
      const { matrix, x } = engine.piece
      bctx.globalAlpha = settingsRef.current.ghostOpacity / 100
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          if (matrix[i][j] !== 0) {
            const drawY = gy + i
            if (drawY >= HIDDEN_ROWS - VISIBLE_HIDDEN_ROWS) {
              drawBlock(bctx, matrix[i][j], (j + x) * BLOCK, (drawY - (HIDDEN_ROWS - VISIBLE_HIDDEN_ROWS)) * BLOCK, BLOCK)
            }
          }
        }
      }
      bctx.globalAlpha = 1

      // Active piece
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          if (matrix[i][j] !== 0) {
            const drawY = engine.piece.y + i
            if (drawY >= HIDDEN_ROWS - VISIBLE_HIDDEN_ROWS) {
              drawBlock(bctx, matrix[i][j], (j + x) * BLOCK, (drawY - (HIDDEN_ROWS - VISIBLE_HIDDEN_ROWS)) * BLOCK, BLOCK)
            }
          }
        }
      }
    }

    // Hold canvas
    if (engine.holdPiece) {
      const hs = engine.holdPiece
      const hmat = ROTATIONS[hs][0]
      hctx.globalAlpha = engine.canHold ? 1 : 0.4
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          if (hmat[i][j] !== 0) {
            const ax = j * HOLD_BLOCK + HOLD_ADJUST_X[hs]
            const ay = i * HOLD_BLOCK + HOLD_ADJUST_Y[hs]
            drawBlock(hctx, hmat[i][j], ax, ay, HOLD_BLOCK)
          }
        }
      }
      hctx.globalAlpha = 1
    }

    // Next canvas
    const queue = engine.getNextQueue()
    queue.forEach((s, idx) => {
      const shape = NEXT_SHAPES[s]
      const rows = shape.length
      const cols = shape[0].length
      const offsetX = Math.floor((4 - cols) / 2) * NEXT_BLOCK + 10
      const offsetY = idx * 70 + Math.floor((2 - rows) / 2) * NEXT_BLOCK + 15
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (shape[r][c] !== 0) {
            drawBlock(nctx, shape[r][c], c*NEXT_BLOCK + offsetX, r*NEXT_BLOCK + offsetY, NEXT_BLOCK)
          }
        }
      }
    })
  }, [drawBlock])

  // ─── Stop all active timers ───────────────────────────────────────────────
  const stopAllTimers = useCallback(() => {
    if (loopRef.current) { cancelAnimationFrame(loopRef.current); loopRef.current = null }
    if (logicTimerRef.current) { clearTimeout(logicTimerRef.current); logicTimerRef.current = null }
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
    if (lockTimerRef.current) { clearTimeout(lockTimerRef.current); lockTimerRef.current = null }
    lockCallbackRef.current = null
  }, [])

  // ─── Game loop ────────────────────────────────────────────────────────────
  const startGame = useCallback(() => {
    // Engine already created in handleRestart during countdown — reuse it
    const engine = engineRef.current
    if (!engine) return
    engine.started = true
    engine.dirty = true
    updateCanvasText(timerDisplayRef.current, '00:00:00', textCacheRef, 'timer')
    startTimeRef.current = Date.now()

    // Clear any leftover timer
    if (timerRef.current) clearInterval(timerRef.current)

    // Función de lock: coloca la pieza y spawna la siguiente
    const doLock = () => {
      const eng = engineRef.current
      if (!eng || eng.gameOver || eng.lines >= TARGET_LINES) return
      // Safety: si la pieza no está en el suelo...
      if (eng._canPlace(eng.piece.matrix, eng.piece.x, eng.piece.y + 1)) {
        if (lockResetsRef.current >= LOCK_RESETS_MAX) {
          // Resets agotados — forzar caída
          while (eng._canPlace(eng.piece.matrix, eng.piece.x, eng.piece.y + 1)) eng.piece.y++
        } else {
          return // aún tiene resets, no colocar en el aire
        }
      }
      eng._placePiece()
      eng._nextPiece()
      lockResetsRef.current = 0
      if (eng.lines !== linesRef.current) {
        linesRef.current = eng.lines
        updateCanvasText(linesDisplayRef.current, String(eng.lines), textCacheRef, 'lines', '#A020F0')
      }
      if (eng.lines >= TARGET_LINES) {
        const ms = Date.now() - startTimeRef.current
        stopAllTimers()
        updateCanvasText(timerDisplayRef.current, toMMSS(ms), textCacheRef, 'timer')
        setFinalTime(toMMSS(ms))
        setPhase('finished')
      }
      if (eng.gameOver) {
        setPhase('gameover')
        stopAllTimers()
      }
    }
    doLockRef.current = doLock

    // Inline helper para iniciar el lock delay (evita deps circulares con startLockDelay)
    const scheduleLock = (cb: () => void) => {
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current)
      lockCallbackRef.current = cb
      lockTimerRef.current = setTimeout(() => {
        lockTimerRef.current = null
        lockCallbackRef.current = null
        cb()
      }, LOCK_DELAY_MS)
    }

    // El timer se actualiza nativamente en el requestAnimationFrame (tick)

    // Input bufferado: si el usuario mantenía una tecla lateral durante el countdown,
    // activar ARR/snap inmediatamente al iniciar el juego (sin primer move, sin DAS delay).
    const sInit = settingsRef.current
    const inState = inputStateRef.current
    if (keysRef.current[sInit.moveLeft]) {
      inState.leftDir = true; inState.lastDir = 'left'; inState.dasComplete = true; inState.arrAcc = 0; inState.leftTime = performance.now()
    } else if (keysRef.current[sInit.moveRight]) {
      inState.rightDir = true; inState.lastDir = 'right'; inState.dasComplete = true; inState.arrAcc = 0; inState.rightTime = performance.now()
    }
    if (keysRef.current[sInit.softDrop]) {
      inState.sdDir = true; inState.sdTime = performance.now(); inState.sdAcc = 0
    }

    setPhase('playing')
  }, [stopAllTimers])

  // ─── Countdown ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (phase !== 'countdown') return
    if (countdown <= 0) { startGame(); return }
    const delay = settings.striderMode ? 333 : 1000
    const t = setTimeout(() => setCountdown(c => c - 1), delay)
    return () => clearTimeout(t)
  }, [phase, countdown, startGame, settings.striderMode])

  // ─── Keyboard handling ────────────────────────────────────────────────────
  const clearMovement = useCallback(() => {
    const input = inputStateRef.current
    input.lastDir = null
  }, [])

  const resetLockIfGroundedRef = useRef<(() => void) | null>(null)

  const processInputRef = useRef<((timestamp: number) => void) | null>(null)

  const startMove = useCallback((dir: 'left' | 'right', skipInitialMove = false) => {
    const input = inputStateRef.current
    const engine = engineRef.current
    if (!engine) return

    input.lastDir = dir
    if (dir === 'left') {
      input.leftDir = true
      input.leftTime = performance.now()
    } else {
      input.rightDir = true
      input.rightTime = performance.now()
    }
    input.dasComplete = false
    input.arrAcc = 0

    if (!skipInitialMove) {
      if (dir === 'left' && engine._canPlace(engine.piece.matrix, engine.piece.x - 1, engine.piece.y)) {
        engine.piece.x--
        engine.dirty = true
      } else if (dir === 'right' && engine._canPlace(engine.piece.matrix, engine.piece.x + 1, engine.piece.y)) {
        engine.piece.x++
        engine.dirty = true
      }
      resetLockIfGroundedRef.current?.()
    }
  }, [])

  // ─── Lock delay helpers ───────────────────────────────────────────────────
  const clearLockTimer = useCallback(() => {
    if (lockTimerRef.current) { clearTimeout(lockTimerRef.current); lockTimerRef.current = null }
  }, [])

  const startLockDelay = useCallback((onLock: () => void) => {
    if (lockTimerRef.current) clearTimeout(lockTimerRef.current)
    lockCallbackRef.current = onLock
    lockTimerRef.current = setTimeout(() => {
      lockTimerRef.current = null
      lockCallbackRef.current = null
      onLock()
    }, LOCK_DELAY_MS)
  }, [])

  // Reinicia el lock delay si la pieza está en el suelo y no se agotaron los resets
  const resetLockIfGrounded = useCallback(() => {
    const e = engineRef.current
    if (!e) return
    const onGround = !e._canPlace(e.piece.matrix, e.piece.x, e.piece.y + 1)
    if (onGround && lockTimerRef.current && lockResetsRef.current < LOCK_RESETS_MAX && lockCallbackRef.current) {
      lockResetsRef.current++
      startLockDelay(lockCallbackRef.current)
    } else if (!onGround && lockTimerRef.current) {
      // La pieza ya no está en el suelo — cancelar lock delay
      clearTimeout(lockTimerRef.current)
      lockTimerRef.current = null
      lockCallbackRef.current = null
    }
  }, [startLockDelay])
  resetLockIfGroundedRef.current = resetLockIfGrounded

  const processInput = useCallback((timestamp: number) => {
    const input = inputStateRef.current
    const dt = timestamp - input.lastTime
    input.lastTime = timestamp

    if (phaseRef.current !== 'playing') return

    const e = engineRef.current
    if (!e || e.gameOver) return

    const s = settingsRef.current

    // Gravity
    input.gravityAcc += dt
    let gravMoved = false
    while (input.gravityAcc >= GRAVITY_MS) {
      input.gravityAcc -= GRAVITY_MS
      if (e.moveDown()) {
        gravMoved = true
      } else {
        // Pieza en el suelo — iniciar lock delay si no está corriendo ya
        if (!lockTimerRef.current && doLockRef.current) {
          startLockDelay(doLockRef.current)
        }
        input.gravityAcc = 0
        break
      }
    }
    if (gravMoved) {
      // La pieza se movió hacia abajo — si ya no está en el suelo, cancelar lock delay
      const onGround = !e._canPlace(e.piece.matrix, e.piece.x, e.piece.y + 1)
      if (!onGround && lockTimerRef.current) {
        clearLockTimer()
        lockResetsRef.current = 0
      }
    }

    // Soft drop
    if (input.sdDir) {
      if (s.infiniteSd) {
        e.instantDrop()
      } else {
        input.sdAcc += dt
        const sdInterval = 1000 / s.sdf
        let moved = false
        while (input.sdAcc >= sdInterval) {
          input.sdAcc -= sdInterval
          if (e.moveDown()) {
             moved = true
          } else {
             // on ground
             if (!lockTimerRef.current && doLockRef.current) {
                 startLockDelay(doLockRef.current)
             }
             input.sdAcc = 0 // prevent accumulating when stuck on ground
             break
          }
        }
        if (moved) {
          const onGround = !e._canPlace(e.piece.matrix, e.piece.x, e.piece.y + 1)
          if (!onGround && lockTimerRef.current) {
             clearLockTimer()
             lockResetsRef.current = 0
          }
        }
      }
    }

    // Lateral move (DAS / ARR)
    const dir = input.lastDir
    if (dir && (dir === 'left' ? input.leftDir : input.rightDir)) {
      const pressTime = dir === 'left' ? input.leftTime : input.rightTime
      const activeTime = timestamp - pressTime

      if (activeTime >= s.das) {
        if (!input.dasComplete) {
          input.dasComplete = true
          input.arrAcc = activeTime - s.das
        } else {
          input.arrAcc += dt
        }

        const effectiveArr = s.infiniteArr ? 0 : s.arr
        if (effectiveArr === 0) {
          // Instant wall snap
          let moved = false
          if (dir === 'left') {
            while (e._canPlace(e.piece.matrix, e.piece.x - 1, e.piece.y)) { e.piece.x--; moved = true }
          } else {
            while (e._canPlace(e.piece.matrix, e.piece.x + 1, e.piece.y)) { e.piece.x++; moved = true }
          }
          if (moved) {
            e.dirty = true
            if (s.infiniteSd && input.sdDir) e.instantDrop()
            resetLockIfGroundedRef.current?.()
          }
          input.arrAcc = 0
        } else {
          // Normal ARR
          let moved = false
          while (input.arrAcc >= effectiveArr) {
            input.arrAcc -= effectiveArr
            if (dir === 'left') {
              if (e._canPlace(e.piece.matrix, e.piece.x - 1, e.piece.y)) { e.piece.x--; moved = true }
              else input.arrAcc = 0
            } else {
              if (e._canPlace(e.piece.matrix, e.piece.x + 1, e.piece.y)) { e.piece.x++; moved = true }
              else input.arrAcc = 0
            }
          }
          if (moved) {
            e.dirty = true
            if (s.infiniteSd && input.sdDir) e.instantDrop()
            resetLockIfGroundedRef.current?.()
          }
        }
      }
    }
  }, [clearLockTimer, startLockDelay])
  processInputRef.current = processInput

  useEffect(() => {
    if (phase !== 'playing') return
    const s = settings

    // Build gameKeys Set once per effect closure, not per keydown event
    const gameKeys = new Set([s.moveLeft, s.moveRight, s.hardDrop, s.softDrop,
                              s.rotateCW, s.rotateCCW, s.rotate180, s.hold, s.reset,
                              ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

    const onKeyDown = (e: KeyboardEvent) => {
      const engine = engineRef.current
      if (!engine || engine.gameOver || engine.lines >= TARGET_LINES) return
      if (showSettingsRef.current) return

      const k = e.key
      // Prevent default for game keys
      if (gameKeys.has(k)) e.preventDefault()

      keysRef.current[k] = true

      if (k === s.reset) { handleRestartRef.current?.(); return }

      if (k === s.hardDrop && !hdFiredRef.current) {
        hdFiredRef.current = true
        // Cancelar lock delay — hardDrop siempre coloca inmediatamente
        clearLockTimer()
        lockResetsRef.current = 0
        engine.hardDrop()
        if (engine.lines !== linesRef.current) {
          linesRef.current = engine.lines
          updateCanvasText(linesDisplayRef.current, String(engine.lines), textCacheRef, 'lines', '#A020F0')
        }
        if (engine.lines >= TARGET_LINES) {
          const ms = Date.now() - startTimeRef.current
          stopAllTimers()
          updateCanvasText(timerDisplayRef.current, toMMSS(ms), textCacheRef, 'timer')
          setFinalTime(toMMSS(ms))
          setPhase('finished')
        }
        if (engine.gameOver) { stopAllTimers(); setPhase('gameover') }
      }
      if (k === s.rotateCW && !rotCWFiredRef.current) {
        rotCWFiredRef.current = true; engine.rotate(1)
        // No reiniciar DAS/ARR — si el timer ya corre, sigue corriendo sin interrupción.
        // Solo para infiniteArr: snap inmediato desde la posición post-rotación/kick.
        if (s.infiniteArr) {
          if (keysRef.current[s.moveLeft]) {
            while (engine._canPlace(engine.piece.matrix, engine.piece.x - 1, engine.piece.y)) engine.piece.x--
            engine.dirty = true
          }
          else if (keysRef.current[s.moveRight]) {
            while (engine._canPlace(engine.piece.matrix, engine.piece.x + 1, engine.piece.y)) engine.piece.x++
            engine.dirty = true
          }
        }
        // Infinite softdrop: re-aplicar si tecla sigue presionada
        if (s.infiniteSd && keysRef.current[s.softDrop]) engine.instantDrop()
        resetLockIfGrounded()
      }
      if (k === s.rotateCCW && !rotCCWFiredRef.current) {
        rotCCWFiredRef.current = true; engine.rotate(-1)
        if (s.infiniteArr) {
          if (keysRef.current[s.moveLeft]) {
            while (engine._canPlace(engine.piece.matrix, engine.piece.x - 1, engine.piece.y)) engine.piece.x--
            engine.dirty = true
          }
          else if (keysRef.current[s.moveRight]) {
            while (engine._canPlace(engine.piece.matrix, engine.piece.x + 1, engine.piece.y)) engine.piece.x++
            engine.dirty = true
          }
        }
        // Infinite softdrop: re-aplicar si tecla sigue presionada
        if (s.infiniteSd && keysRef.current[s.softDrop]) engine.instantDrop()
        resetLockIfGrounded()
      }
      if (k === s.rotate180 && !rot180FiredRef.current) {
        rot180FiredRef.current = true; engine.rotate180()
        if (s.infiniteArr) {
          if (keysRef.current[s.moveLeft]) {
            while (engine._canPlace(engine.piece.matrix, engine.piece.x - 1, engine.piece.y)) engine.piece.x--
            engine.dirty = true
          }
          else if (keysRef.current[s.moveRight]) {
            while (engine._canPlace(engine.piece.matrix, engine.piece.x + 1, engine.piece.y)) engine.piece.x++
            engine.dirty = true
          }
        }
        // Infinite softdrop: re-aplicar si tecla sigue presionada
        if (s.infiniteSd && keysRef.current[s.softDrop]) engine.instantDrop()
        resetLockIfGrounded()
      }
      if (k === s.hold && !holdFiredRef.current) {
        holdFiredRef.current = true; engine.hold()
        // Hold cambia la pieza — limpiar lock delay. No reiniciar DAS.
        clearLockTimer()
        lockResetsRef.current = 0
        // Infinite softdrop: re-aplicar si tecla sigue presionada
        if (s.infiniteSd && keysRef.current[s.softDrop]) engine.instantDrop()
      }
      if (k === s.moveLeft && inputStateRef.current.lastDir !== 'left') {
        startMove('left')
      }
      if (k === s.moveRight && inputStateRef.current.lastDir !== 'right') {
        startMove('right')
      }
      if (k === s.softDrop) {
        inputStateRef.current.sdDir = true
        inputStateRef.current.sdTime = performance.now()
        inputStateRef.current.sdAcc = 0
        
        if (s.infiniteSd) {
          engine.instantDrop()
        }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.key] = false
      const s = settings
      if (e.key === s.hardDrop) hdFiredRef.current = false
      if (e.key === s.rotateCW)  rotCWFiredRef.current  = false
      if (e.key === s.rotateCCW) rotCCWFiredRef.current = false
      if (e.key === s.rotate180) rot180FiredRef.current = false
      if (e.key === s.hold) holdFiredRef.current = false
      if (e.key === s.moveLeft || e.key === s.moveRight) {
        if (e.key === s.moveLeft) inputStateRef.current.leftDir = false
        if (e.key === s.moveRight) inputStateRef.current.rightDir = false

        // Solo actuar si la tecla soltada era la dirección activa actualmente.
        // Si ya se cambió de dirección en onKeyDown, no hacer nada aquí.
        const releasedActive = (e.key === s.moveLeft && inputStateRef.current.lastDir === 'left') ||
                               (e.key === s.moveRight && inputStateRef.current.lastDir === 'right')
        if (releasedActive) {
          clearMovement()
          // Reanudar la otra dirección si sigue held — sin movimiento inmediato
          if (e.key === s.moveLeft && keysRef.current[s.moveRight]) startMove('right', true)
          if (e.key === s.moveRight && keysRef.current[s.moveLeft]) startMove('left', true)
        }
      }
      if (e.key === s.softDrop) {
        inputStateRef.current.sdDir = false
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
    }
   
  }, [phase, settings, startMove, clearMovement, stopAllTimers, resetLockIfGrounded, clearLockTimer, startLockDelay])

  // Rebind key capture
  useEffect(() => {
    if (!rebindKey) return
    const capture = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setLocalSettings(prev => ({ ...prev, [rebindKey]: e.key }))
      setRebindKey(null)
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  }, [rebindKey])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (loopRef.current) cancelAnimationFrame(loopRef.current)
      if (logicTimerRef.current) clearTimeout(logicTimerRef.current)
      if (timerRef.current) clearInterval(timerRef.current)
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current)
    }
  }, [])

  const handleRestart = useCallback(() => {
    stopAllTimers()
    clearMovement()
    inputStateRef.current.sdDir = false
    clearLockTimer()
    lockResetsRef.current = 0

    // Reset all key states to prevent stuck keys across restarts
    keysRef.current = {}
    hdFiredRef.current = false
    rotCWFiredRef.current = false
    rotCCWFiredRef.current = false
    rot180FiredRef.current = false
    holdFiredRef.current = false

    // Pre-create engine so next/hold are visible during countdown
    engineRef.current = new TetrisEngine()
    startTimeRef.current = 0
    linesRef.current = 0
    updateCanvasText(linesDisplayRef.current, '0', textCacheRef, 'lines', '#A020F0')
    updateCanvasText(timerDisplayRef.current, '00:00:00', textCacheRef, 'timer')
    updateCanvasText(ppsDisplayRef.current, '0.00', textCacheRef, 'pps')
    
    // Reset TPS counters on restart
    tpsFramesRef.current = 0
    tpsLastTimeRef.current = performance.now()
    updateCanvasText(tpsDisplayRef.current, '0', textCacheRef, 'tps')

    // Logic Loop (Variable TPS based on FPS setting)
    let expectedNextTick = performance.now()
    
    const logicLoop = () => {
      const now = performance.now()
      const targetFps = settingsRef.current.fps
      
      if (targetFps !== 'vsync') {
        const tickRate = 1000 / (targetFps as number)
        if (processInputRef.current) processInputRef.current(now)
        
        tpsFramesRef.current++
        if (now - tpsLastTimeRef.current >= 1000) {
          updateCanvasText(tpsDisplayRef.current, String(tpsFramesRef.current), textCacheRef, 'tps')
          tpsFramesRef.current = 0
          tpsLastTimeRef.current = now
        }
        
        expectedNextTick += tickRate
        if (now > expectedNextTick + tickRate * 10) expectedNextTick = now
        const delay = Math.max(0, expectedNextTick - performance.now())
        logicTimerRef.current = setTimeout(logicLoop, delay)
      } else {
        expectedNextTick = performance.now()
        logicTimerRef.current = setTimeout(logicLoop, 50)
      }
    }
    logicLoop()

    // Start render loop immediately so pieces show during countdown (rAF)
    lastFrameRef.current = 0
    let lastClockUpdate = 0
    const tick = (timestamp: number) => {
      loopRef.current = requestAnimationFrame(tick)
      
      const targetFps = settingsRef.current.fps

      const updateClocks = () => {
        if (timestamp - lastClockUpdate < 33) return
        lastClockUpdate = timestamp
        if (startTimeRef.current !== 0 && engineRef.current && !engineRef.current.gameOver && engineRef.current.lines < TARGET_LINES) {
          const elapsed = Date.now() - startTimeRef.current
          const newTimer = toMMSS(elapsed)
          updateCanvasText(timerDisplayRef.current, newTimer, textCacheRef, 'timer')
          
          const secs = elapsed / 1000
          const pps = secs > 0 ? engineRef.current.piecesPlaced / secs : 0
          updateCanvasText(ppsDisplayRef.current, pps.toFixed(2), textCacheRef, 'pps')
        }
      }
      
      if (targetFps === 'vsync') {
        if (processInputRef.current) processInputRef.current(timestamp)
        tpsFramesRef.current++
        if (timestamp - tpsLastTimeRef.current >= 1000) {
          updateCanvasText(tpsDisplayRef.current, String(tpsFramesRef.current), textCacheRef, 'tps')
          tpsFramesRef.current = 0
          tpsLastTimeRef.current = timestamp
        }
      }
      
      if (targetFps === 'vsync') {
        if (engineRef.current?.dirty) {
          drawBoard()
          engineRef.current.dirty = false
        }
        updateClocks()
        return
      }
      
      const interval = 1000 / (targetFps as number)
      if (timestamp - lastFrameRef.current >= interval) {
        lastFrameRef.current = timestamp - ((timestamp - lastFrameRef.current) % interval)
        if (engineRef.current?.dirty) {
          drawBoard()
          engineRef.current.dirty = false
        }
        updateClocks()
      }
    }
    loopRef.current = requestAnimationFrame(tick)

    setCountdown(3)
    setPhase('countdown')
  }, [stopAllTimers, clearMovement, clearLockTimer, drawBoard])

  // Keep ref in sync so keyDown can call it without circular deps
  handleRestartRef.current = handleRestart
  settingsRef.current = settings
  showSettingsRef.current = showSettings

  const handleSaveSettings = () => {
    setSettings(localSettings)
    saveSettings(localSettings)
    setShowSettings(false)
  }

  return (
    <div className={styles.wrapper}>
      {/* Header */}
      <div className={styles.header}>
        <button className={styles.closeBtn} onClick={onClose}>
          ← Volver al Home
        </button>
        <div className={styles.titleArea}>
          <span className={styles.gameTitle}>SPRINT</span>
          <span className={styles.gameSub}>40 LÍNEAS</span>
        </div>
        <button
          className={styles.settingsBtn}
          onClick={() => { setLocalSettings({ ...settings }); setShowSettings(s => !s) }}
        >
          ⚙ Configuración
        </button>
      </div>

      {/* Settings Panel */}
      {showSettings && (
        <>
          <div className={styles.settingsBackdrop} onClick={() => setShowSettings(false)} />
          <div className={styles.settingsPanel}>
            <div className={styles.settingsPanelHeader}>
              <span className={styles.settingsPanelTitle}>CONFIGURACIÓN</span>
              <button className={styles.settingsCloseX} onClick={() => setShowSettings(false)}>✕</button>
            </div>
          <div className={styles.settingsGrid}>
            <div className={styles.settingsCol}>
              <h4 className={styles.settingsHead}>HANDLING</h4>
              <label className={styles.settingRow}>
                <span>ARR (ms)</span>
                <input type="number" min={0} max={500} value={localSettings.arr}
                  className={`${styles.numInput} ${localSettings.infiniteArr ? styles.numInputDisabled : ''}`}
                  disabled={localSettings.infiniteArr}
                  onChange={e => setLocalSettings(p => ({...p, arr: +e.target.value}))} />
              </label>
              <label className={styles.settingRowCheck}>
                <input type="checkbox" checked={localSettings.infiniteArr}
                  onChange={e => setLocalSettings(p => ({...p, infiniteArr: e.target.checked}))} />
                <span>ARR Cero</span>
              </label>
              <label className={styles.settingRow}>
                <span>DAS (ms)</span>
                <input type="number" min={0} max={500} value={localSettings.das}
                  className={styles.numInput}
                  onChange={e => setLocalSettings(p => ({...p, das: +e.target.value}))} />
              </label>
              <label className={styles.settingRow}>
                <span>SDF</span>
                <input type="number" min={1} max={60} value={localSettings.sdf}
                  className={`${styles.numInput} ${localSettings.infiniteSd ? styles.numInputDisabled : ''}`}
                  disabled={localSettings.infiniteSd}
                  onChange={e => setLocalSettings(p => ({...p, sdf: +e.target.value}))} />
              </label>
              <label className={styles.settingRowCheck}>
                <input type="checkbox" checked={localSettings.infiniteSd}
                  onChange={e => setLocalSettings(p => ({...p, infiniteSd: e.target.checked}))} />
                <span>Softdrop Infinito</span>
              </label>
              <div className={styles.settingsDivider} />
              <label className={styles.settingRowCheck}>
                <input type="checkbox" checked={localSettings.striderMode}
                  onChange={e => setLocalSettings(p => ({...p, striderMode: e.target.checked}))} />
                <span>Modo Strider <span className={styles.settingHint}>(countdown ×3)</span></span>
              </label>
              <div className={styles.settingsDivider} />
              <h4 className={styles.settingsHead}>VISUALES</h4>
              <label className={styles.settingRow}>
                <span>Opacidad Sombra: <span className={styles.settingHint}>{localSettings.ghostOpacity}%</span></span>
                <input type="range" min={0} max={100} value={localSettings.ghostOpacity}
                  className={styles.rangeInput}
                  onChange={e => setLocalSettings(p => ({...p, ghostOpacity: +e.target.value}))} />
              </label>
              <label className={styles.settingRow}>
                <span>Opacidad Cuadrícula: <span className={styles.settingHint}>{localSettings.gridOpacity}%</span></span>
                <input type="range" min={0} max={100} value={localSettings.gridOpacity}
                  className={styles.rangeInput}
                  onChange={e => setLocalSettings(p => ({...p, gridOpacity: +e.target.value}))} />
              </label>
              <div className={styles.settingsDivider} />
              <div className={styles.fpsSection}>
                <span className={styles.fpsLabel}>TPS (Velocidad Lógica)</span>
                <div className={styles.fpsOptions}>
                  {([60, 120, 240, 'vsync'] as const).map(opt => (
                    <button
                      key={opt}
                      className={`${styles.fpsBtn} ${
                        String(localSettings.fps) === String(opt) ? styles.fpsBtnActive : ''
                      }`}
                      onClick={() => setLocalSettings(p => ({...p, fps: opt}))}
                    >
                      {opt === 'vsync' ? 'VSync' : opt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className={styles.settingsCol}>
              <h4 className={styles.settingsHead}>CONTROLES</h4>
              {CONTROL_KEYS.map(({ key, label }) => (
                <div key={key} className={styles.settingRow}>
                  <span>{label}</span>
                  <button
                    className={`${styles.rebindBtn} ${rebindKey === key ? styles.rebindActive : ''}`}
                    onClick={() => setRebindKey(rebindKey === key ? null : key)}
                  >
                    {rebindKey === key ? '...' : keyDisplay(localSettings[key] as string)}
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div className={styles.settingsActions}>
            <button className={styles.saveBtn} onClick={handleSaveSettings}>Guardar</button>
            <button className={styles.cancelBtn} onClick={() => setShowSettings(false)}>Cancelar</button>
          </div>
        </div>
        </>
      )}

      {/* Game area */}
      <div className={styles.gameArea}>
        {/* Left panel */}
        <div className={styles.leftPanel}>
          <div className={styles.panelBox}>
            <div className={styles.panelLabel}>HOLD</div>
            <div className={styles.canvasWrap}>
              <canvas ref={holdRef} width={HOLD_BLOCK * 4} height={HOLD_BLOCK * 4} className={styles.holdCanvas} />
            </div>
          </div>
          <div className={styles.panelBox}>
            <div className={styles.panelLabel}>TIEMPO</div>
            <div className={styles.statValue}>
              <canvas ref={timerDisplayRef} width={106} height={22} className={styles.statCanvas} />
            </div>
          </div>
          <div className={styles.panelBox}>
            <div className={styles.panelLabel}>LÍNEAS</div>
            <div className={styles.statValue}>
              <canvas ref={linesDisplayRef} width={40} height={22} className={styles.statCanvas} />
              <span className={styles.linesSep}>/</span>
              <span className={styles.linesTarget}>{TARGET_LINES}</span>
            </div>
          </div>
          <div className={styles.panelBox}>
            <div className={styles.panelLabel}>PPS</div>
            <div className={styles.statValue}>
              <canvas ref={ppsDisplayRef} width={106} height={22} className={styles.statCanvas} />
            </div>
          </div>
          <div className={styles.panelBox}>
            <div className={styles.panelLabel}>TPS</div>
            <div className={styles.statValue}>
              <canvas ref={tpsDisplayRef} width={106} height={22} className={styles.statCanvas} />
            </div>
          </div>
          <button className={styles.restartBtn} onClick={handleRestart} title="Reiniciar">
            ↺ Reiniciar
          </button>
        </div>

        {/* Board */}
        <div className={styles.boardWrap}>
          <canvas
            ref={boardRef}
            width={BOARD_COLS * BLOCK}
            height={(BOARD_ROWS + VISIBLE_HIDDEN_ROWS) * BLOCK}
            className={styles.board}
          />
          {/* Countdown overlay */}
          {phase === 'countdown' && (
            <div className={styles.overlay}>
              <div className={styles.countdownNum}>
                {countdown > 0 ? countdown : 'GO!'}
              </div>
            </div>
          )}
          {/* Finished overlay */}
          {(phase === 'finished' || phase === 'gameover') && (
            <div className={styles.overlay}>
              <div className={styles.resultBox}>
                {phase === 'finished' ? (
                  <>
                    <div className={styles.resultTitle}>¡SPRINT COMPLETO!</div>
                    <div className={styles.resultTime}>{finalTime}</div>
                    <div className={styles.resultSub}>40 líneas limpiadas</div>
                  </>
                ) : (
                  <>
                    <div className={styles.resultTitle}>GAME OVER</div>
                    <div className={styles.resultSub}>{linesRef.current} / {TARGET_LINES} líneas</div>
                  </>
                )}
                <button className={styles.retryBtn} onClick={handleRestart}>
                  Volver a Intentar
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right panel */}
        <div className={styles.rightPanel}>
          <div className={styles.panelBox}>
            <div className={styles.panelLabel}>NEXT</div>
            <div className={styles.canvasWrap}>
              <canvas ref={nextRef} width={NEXT_BLOCK * 4 + 20} height={5 * 70 + 20} className={styles.nextCanvas} />
            </div>
          </div>
          <div className={styles.controlsInfo}>
            <div className={styles.panelLabel}>CONTROLES</div>
            <div className={styles.controlsList}>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.moveLeft)}</kbd><span>Izquierda</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.moveRight)}</kbd><span>Derecha</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.hardDrop)}</kbd><span>Hard Drop</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.softDrop)}</kbd><span>Soft Drop</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.rotateCW)}</kbd><span>Rotar →</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.rotateCCW)}</kbd><span>Rotar ←</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.rotate180)}</kbd><span>Rotar 180°</span></div>
              <div className={styles.controlRow}><kbd>{keyDisplay(settings.hold)}</kbd><span>Hold</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
