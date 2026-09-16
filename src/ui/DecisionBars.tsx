import { ACTIONS, BOARD_COLS } from '../tetris/engine'
import type { DecisionResult } from '../agent/agent'
import { ACTION_INFO } from './actions'

/** Una línea con lo que hace la mosca ahora mismo, y su preferencia por columna para la pieza actual. */
export function FlySays({ decision }: { decision: DecisionResult | null }) {
  if (!decision) return <div className="fly-says">🪰 Fly is waiting…</div>
  if (decision.thinking) {
    return (
      <div className="fly-says" style={{ borderColor: '#78c8ff' }}>
        <span className="fly-says-main">
          🪰 Fly is <b style={{ color: '#78c8ff' }}>thinking…</b>
        </span>
        <span className="fly-says-sub">
          evaluating board connectome & column probabilities
        </span>
      </div>
    )
  }
  if (decision.aiming) {
    return (
      <div className="fly-says" style={{ borderColor: '#ffd24d' }}>
        <span className="fly-says-main">
          🪰 Fly is <b style={{ color: '#ffd24d' }}>locking target…</b>
        </span>
        <span className="fly-says-sub">
          aligned with column {decision.target ? decision.target.x + 1 : ''}, rotation {decision.target?.r ?? 0} · preparing drop
        </span>
      </div>
    )
  }
  const info = ACTION_INFO[decision.action]
  return (
    <div className="fly-says" style={{ borderColor: info.color }}>
      <span className="fly-says-main">
        🪰 Fly presses <b style={{ color: info.color }}>{info.label}</b>
      </span>
      <span className="fly-says-sub">
        {decision.guided ? '🎓 teacher lesson · ' : ''}
        {decision.actionProbs
          ? `libertad tecla a tecla · ${(decision.confidence * 100).toFixed(0)}% prob`
          : decision.target
          ? `target col ${decision.target.x + 1}, rot ${decision.target.r} · ${(decision.confidence * 100).toFixed(0)}% sure`
          : 'piece locked'}
      </span>
    </div>
  )
}

const ACTION_SHORT_LABELS: Record<string, string> = {
  left: '←',
  right: '→',
  rotateCW: '↻',
  rotateCCW: '↺',
  softDrop: '↓',
  hardDrop: '⤓',
  none: '·',
}

export function ColumnBars({ decision }: { decision: DecisionResult | null }) {
  if (decision?.actionProbs) {
    const probs = decision.actionProbs
    const max = Math.max(...probs, 1e-6)
    return (
      <div className="colbars" title="Preferencia de la mosca por cada botón físico (micro-acciones libres)">
        {ACTIONS.map((a, i) => {
          const info = ACTION_INFO[a]
          const p = probs[i] ?? 0
          return (
            <span key={a} className="colbar" title={`${info.label}: ${(p * 100).toFixed(1)}%`}>
              <span
                className="colbar-fill"
                style={{
                  height: `${(100 * p) / max}%`,
                  backgroundColor: info.color,
                  opacity: 0.4 + 0.6 * (p / max),
                }}
              />
              <span className="colbar-label" style={{ color: info.color, fontSize: '10px' }}>
                {ACTION_SHORT_LABELS[a] ?? a}
              </span>
            </span>
          )
        })}
      </div>
    )
  }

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
