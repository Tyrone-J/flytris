import { useEffect, useRef } from 'react'
import { ACTIVITY_GROUPS, type ActivityGroup, type DecisionResult } from '../agent/agent'

const LABELS: Record<ActivityGroup, string> = {
  visual: 'Visual (Tm)',
  KC: 'Kenyon cells',
  MBON: 'MBON (MB output)',
  PAM: 'PAM (reward DA)',
  PPL1: 'PPL1 (punish DA)',
  DN: 'Descending',
  sugar: 'Sugar',
  bitter: 'Bitter',
}

const HUE: Record<ActivityGroup, number> = { visual: 200, KC: 270, MBON: 300, PAM: 45, PPL1: 20, DN: 160, sugar: 95, bitter: 0 }
const COLS = 160
const LABEL_W = 132
const ROW_H = 18

/** Mapa de calor que avanza con cada decisión: una fila por grupo de neuronas. */
export function BrainPanel({ decision }: { decision: DecisionResult | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const hist = useRef<Record<ActivityGroup, number>[]>([])
  const da = useRef<number[]>([])

  useEffect(() => {
    if (decision) {
      hist.current.push(decision.rates)
      da.current.push(decision.dopamine)
      if (hist.current.length > COLS) { hist.current.shift(); da.current.shift() }
    }
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const W = ctx.canvas.width, H = ctx.canvas.height
    ctx.clearRect(0, 0, W, H)
    const cellW = (W - LABEL_W - 56) / COLS
    ACTIVITY_GROUPS.forEach((g, row) => {
      const y = row * ROW_H
      ctx.fillStyle = 'rgba(230,232,236,0.75)'
      ctx.font = '12px system-ui, sans-serif'
      ctx.textBaseline = 'middle'
      ctx.fillText(LABELS[g], 0, y + ROW_H / 2)
      hist.current.forEach((rates, i) => {
        const level = Math.min(1, Math.log1p(rates[g]) / Math.log1p(100))
        ctx.fillStyle = `hsla(${HUE[g]}, 85%, ${12 + level * 55}%, ${0.25 + level * 0.75})`
        ctx.fillRect(LABEL_W + i * cellW, y + 2, Math.ceil(cellW), ROW_H - 4)
      })
      ctx.fillStyle = 'rgba(230,232,236,0.9)'
      ctx.textAlign = 'right'
      ctx.fillText(decision ? `${decision.rates[g].toFixed(1)} Hz` : '— Hz', W - 2, y + ROW_H / 2)
      ctx.textAlign = 'left'
    })
    const y0 = ACTIVITY_GROUPS.length * ROW_H + 18
    ctx.fillStyle = 'rgba(230,232,236,0.75)'
    ctx.fillText('Dopamine', 0, y0)
    ctx.strokeStyle = 'hsl(45, 95%, 60%)'
    ctx.beginPath()
    da.current.forEach((v, i) => {
      const x = LABEL_W + i * cellW, y = y0 - v * 12
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
    })
    ctx.stroke()
  }, [decision])

  return <canvas ref={ref} className="brain" width={640} height={ACTIVITY_GROUPS.length * ROW_H + 36} />
}
