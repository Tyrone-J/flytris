import { ACTIVITY_GROUPS, type ActivityGroup, type DecisionResult } from '../agent/agent'

const LABEL: Record<ActivityGroup, string> = {
  visual: 'Visual (medulla)',
  KC: 'Mushroom body KC',
  MBON: 'MB output',
  PAM: 'Reward dopamine',
  PPL1: 'Punish dopamine',
  DN: 'Descending motor',
  sugar: 'Sugar taste',
  bitter: 'Bitter taste',
}
const COLOR: Record<ActivityGroup, string> = {
  visual: '#4da3ff', KC: '#a06bff', MBON: '#ff5fd6', PAM: '#ffcc33', PPL1: '#ff8c42', DN: '#3ddc97', sugar: '#9be86b', bitter: '#ff5252',
}

/** Panel compacto de actividad por grupo de neuronas: punto de color, nombre y barra (escala log hasta 100 Hz). */
export function BrainStats({ decision }: { decision: DecisionResult | null }) {
  return (
    <div className="brain-stats">
      {ACTIVITY_GROUPS.map((g) => {
        const hz = decision?.rates[g] ?? 0
        const level = Math.min(1, Math.log1p(hz) / Math.log1p(100))
        return (
          <div key={g} className="bs-row">
            <i style={{ background: COLOR[g], boxShadow: level > 0.05 ? `0 0 6px ${COLOR[g]}` : 'none' }} />
            <span className="bs-label" style={{ color: level > 0.05 ? COLOR[g] : undefined }}>{LABEL[g]}</span>
            <span className="bs-track"><span className="bs-fill" style={{ width: `${(level * 100).toFixed(0)}%`, background: COLOR[g] }} /></span>
            <span className="bs-hz">{hz.toFixed(0)}</span>
          </div>
        )
      })}
    </div>
  )
}
