import { useEffect, useRef } from 'react'
import { BOARD_COLS } from '../tetris/engine'
import { DRILL_MAPS, RANDOM_DRILL } from '../agent/drills'

const CELL = 9
const PREVIEW_ROWS = 6

/** Miniatura de un mapa: bloques grises sobre las últimas filas del tablero. */
function MapPreview({ rows }: { rows: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const W = BOARD_COLS * CELL, H = PREVIEW_ROWS * CELL
    ctx.fillStyle = '#07080c'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    for (let c = 1; c < BOARD_COLS; c++) { ctx.beginPath(); ctx.moveTo(c * CELL, 0); ctx.lineTo(c * CELL, H); ctx.stroke() }
    for (let r = 1; r < PREVIEW_ROWS; r++) { ctx.beginPath(); ctx.moveTo(0, r * CELL); ctx.lineTo(W, r * CELL); ctx.stroke() }
    const top = PREVIEW_ROWS - rows.length
    rows.forEach((row, i) => {
      for (let c = 0; c < BOARD_COLS; c++) {
        if (row[c] !== '#') continue
        ctx.fillStyle = '#8a8f98'
        ctx.fillRect(c * CELL + 1, (top + i) * CELL + 1, CELL - 2, CELL - 2)
        ctx.fillStyle = 'rgba(255,255,255,0.18)'
        ctx.fillRect(c * CELL + 1, (top + i) * CELL + 1, CELL - 2, 2)
      }
    })
  }, [rows])
  return <canvas ref={ref} width={BOARD_COLS * CELL} height={PREVIEW_ROWS * CELL} className="map-preview" />
}

interface Props {
  enabled: number[]
  onChange: (enabled: number[]) => void
  /** Empezar ahora mismo una partida con este mapa (RANDOM_DRILL = aleatorio, null = partida normal). */
  onPlay: (index: number | null) => void
  onClose: () => void
}

/** Galería de mapas de entrenamiento: elige con cuáles practica la mosca. */
export function DrillMapsPanel({ enabled, onChange, onPlay, onClose }: Props) {
  const toggle = (i: number) => onChange(enabled.includes(i) ? enabled.filter((x) => x !== i) : [...enabled, i])
  const all = [RANDOM_DRILL, ...DRILL_MAPS.map((_, i) => i)]
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <h3>Training maps</h3>
          <div className="controls">
            <button onClick={() => onChange(all)}>All</button>
            <button onClick={() => onChange([])}>None</button>
            <button onClick={() => onPlay(null)} title="Start a normal game now (empty board)">▶ Play empty board</button>
            <button onClick={onClose}>✕ Close</button>
          </div>
        </div>
        <p className="muted">
          Games that start as a drill use one of the enabled maps (gray blocks). One or two well-placed pieces clear a line, so the
          fly tastes sugar every few pieces. The "Drills" slider sets how many games start this way.
        </p>
        <div className="map-grid">
          <label className={`map-card ${enabled.includes(RANDOM_DRILL) ? 'on' : ''}`}>
            <input type="checkbox" checked={enabled.includes(RANDOM_DRILL)} onChange={() => toggle(RANDOM_DRILL)} />
            <MapPreview rows={['####..####', '####..####']} />
            <span>Random (1–4 rows, gap of 1–3)</span>
            <button className="play-btn" onClick={(e) => { e.preventDefault(); onPlay(RANDOM_DRILL) }}>▶ Play</button>
          </label>
          {DRILL_MAPS.map((m, i) => (
            <label key={m.name} className={`map-card ${enabled.includes(i) ? 'on' : ''}`}>
              <input type="checkbox" checked={enabled.includes(i)} onChange={() => toggle(i)} />
              <MapPreview rows={m.rows} />
              <span>{m.name}</span>
              <button className="play-btn" onClick={(e) => { e.preventDefault(); onPlay(i) }}>▶ Play</button>
            </label>
          ))}
        </div>
      </div>
    </div>
  )
}
