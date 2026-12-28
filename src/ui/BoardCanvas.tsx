import { useEffect, useRef, useState } from 'react'
import { BOARD_COLS, BOARD_ROWS, PIECE_COLORS, PIECE_KEYS } from '../tetris/engine'
import type { Frame } from '../agent/protocol'

const DEFAULT_CELL = 32

function colorOf(v: number) {
  return PIECE_COLORS[PIECE_KEYS[v - 1]] ?? '#8a8f98'
}

function block(ctx: CanvasRenderingContext2D, r: number, c: number, color: string, CELL: number) {
  const x = c * CELL, y = r * CELL
  ctx.fillStyle = color
  ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2)
  ctx.fillStyle = 'rgba(255,255,255,0.18)'
  ctx.fillRect(x + 1, y + 1, CELL - 2, 4)
}

function getLocomotorAction(frame: Frame | null): string {
  if (!frame) return 'STANDBY'
  if (frame.mode === 'pause') return 'PAUSE'
  if (frame.decision?.gameOver) return 'TOP OUT'
  if (frame.decision?.cleared) return 'REWARD'
  if (frame.decision?.thinking) return 'THINKING'
  if (frame.decision?.aiming) return 'LOCK TARGET'

  const action = frame.decision?.action
  switch (action) {
    case 'left':
      return 'WALK LEFT'
    case 'right':
      return 'WALK RIGHT'
    case 'rotateCW':
      return 'ROTATE CW'
    case 'rotateCCW':
      return 'ROTATE CCW'
    case 'softDrop':
      return 'SOFT DROP'
    case 'hardDrop':
      return 'HARD DROP'
    case 'none':
    default:
      return 'WALK'
  }
}

export function BoardCanvas({ frame, cell = DEFAULT_CELL }: { frame: Frame | null; cell?: number }) {
  const CELL = cell
  const ref = useRef<HTMLCanvasElement>(null)
  const flash = useRef(0)
  const topOut = useRef(0)
  // Fuerza un redibujado cuando acaban los destellos, para que no se queden pegados en pausa.
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (frame?.decision?.cleared) flash.current = performance.now()
    if (frame?.decision?.gameOver) topOut.current = performance.now()
  }, [frame])

  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx || !frame) return
    ctx.clearRect(0, 0, BOARD_COLS * CELL, BOARD_ROWS * CELL)
    ctx.strokeStyle = 'rgba(255,255,255,0.05)'
    for (let c = 1; c < BOARD_COLS; c++) { ctx.beginPath(); ctx.moveTo(c * CELL, 0); ctx.lineTo(c * CELL, BOARD_ROWS * CELL); ctx.stroke() }
    for (let r = 1; r < BOARD_ROWS; r++) { ctx.beginPath(); ctx.moveTo(0, r * CELL); ctx.lineTo(BOARD_COLS * CELL, r * CELL); ctx.stroke() }
    for (let r = 0; r < BOARD_ROWS; r++)
      for (let c = 0; c < BOARD_COLS; c++) {
        const v = frame.board[r * BOARD_COLS + c]
        if (v) block(ctx, r, c, colorOf(v), CELL)
      }
    const pieceColor = PIECE_COLORS[frame.piece] ?? '#fff'
    ctx.globalAlpha = 0.25
    for (const [r, c] of frame.ghostCells) block(ctx, r, c, pieceColor, CELL)
    ctx.globalAlpha = 1
    for (const [r, c] of frame.pieceCells) block(ctx, r, c, pieceColor, CELL)
    const since = performance.now() - flash.current
    if (since < 400) {
      ctx.fillStyle = `rgba(255, 214, 102, ${0.35 * (1 - since / 400)})`
      ctx.fillRect(0, 0, BOARD_COLS * CELL, BOARD_ROWS * CELL)
    }
    // Top-out: destello rojo, la "sensación mala"
    const sinceOver = performance.now() - topOut.current
    if (sinceOver < 700) {
      ctx.fillStyle = `rgba(255, 70, 70, ${0.45 * (1 - sinceOver / 700)})`
      ctx.fillRect(0, 0, BOARD_COLS * CELL, BOARD_ROWS * CELL)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 22px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('TOP OUT · bitter', (BOARD_COLS * CELL) / 2, (BOARD_ROWS * CELL) / 2)
    }
    const remaining = Math.max(700 - sinceOver, 400 - (performance.now() - flash.current))
    if (remaining > 0) { const id = setTimeout(() => setTick((t) => t + 1), remaining + 20); return () => clearTimeout(id) }
  }, [frame, tick, CELL])

  const actionState = getLocomotorAction(frame)

  return (
    <div className="board-container">
      <canvas ref={ref} className="board" width={BOARD_COLS * CELL} height={BOARD_ROWS * CELL} />
      <div className="board-hud">
        <div className="board-hud-title">FLYWIRE CONNECTOME · 50k NEURONS</div>
        <div className="board-hud-action">FLY STATE [{actionState}]</div>
      </div>
    </div>
  )
}
