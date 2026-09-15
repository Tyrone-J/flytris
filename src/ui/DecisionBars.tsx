import { BOARD_COLS } from '../tetris/engine'
import type { DecisionResult } from '../agent/agent'
import { ACTION_INFO } from './actions'

/** Una línea con lo que hace la mosca ahora mismo, y su preferencia por columna para la pieza actual. */
export function FlySays({ decision }: { decision: DecisionResult | null }) {
  if (!decision) return <div className="fly-says">🪰 Fly is waiting…</div>
  const info = ACTION_INFO[decision.action]
  return (
    <div className="fly-says" style={{ borderColor: info.color }}>
      <span className="fly-says-main">
        🪰 Fly presses <b style={{ color: info.color }}>{info.label}</b>
      </span>
      <span className="fly-says-sub">
        {decision.guided ? '🎓 teacher lesson · ' : ''}
        {decision.target ? `target column ${decision.target.x + 1}, rotation ${decision.target.r} · ${(decision.confidence * 100).toFixed(0)}% sure` : 'piece locked'}
      </span>
    </div>
  )
}

export function ColumnBars({ decision }: { decision: DecisionResult | null }) {
  const probs = decision?.columnProbs ?? Array(BOARD_COLS).fill(1 / BOARD_COLS)
  const max = Math.max(...probs, 1e-6)
  return (
    <div className="colbars" title="Where the fly wants to put the current piece (probability per column)">
      {probs.map((p, i) => (
        <span key={i} className="colbar">
          <span className="colbar-fill" style={{ height: `${(100 * p) / max}%`, opacity: 0.35 + 0.65 * (p / max) }} />
          <span className="colbar-label">{i + 1}</span>
        </span>
      ))}
    </div>
  )
}
