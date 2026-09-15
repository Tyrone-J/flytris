import { ACTIONS } from '../tetris/engine'
import type { DecisionResult } from '../agent/agent'
import { ACTION_INFO } from './actions'

/** Lo que "piensa" la mosca: probabilidad de cada botón según su actividad neuronal. */
export function DecisionBars({ decision }: { decision: DecisionResult | null }) {
  return (
    <div className="bars">
      {decision?.guided && <div className="hint-badge">🎓 El maestro guía la pata</div>}
      {ACTIONS.map((a, i) => {
        const p = decision?.probs[i] ?? 1 / ACTIONS.length
        const chosen = decision?.actionIndex === i
        return (
          <div key={a} className={`bar ${chosen ? 'chosen' : ''}`}>
            <span className="bar-label">{ACTION_INFO[a].label}</span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: `${(p * 100).toFixed(1)}%`, background: ACTION_INFO[a].color }} />
            </span>
            <span className="bar-value">{(p * 100).toFixed(0)}%</span>
          </div>
        )
      })}
    </div>
  )
}
