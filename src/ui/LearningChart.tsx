import { useEffect, useRef } from 'react'
import type { EpisodeStats } from '../agent/agent'

type Metric = 'pieces' | 'lines' | 'linesSolo'

/** Piezas o líneas por episodio, con media móvil y la referencia de pulsar al azar. */
export function LearningChart({ history, baseline, metric }: { history: EpisodeStats[]; baseline: number; metric: Metric }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const W = ctx.canvas.width, H = ctx.canvas.height, pad = 28
    ctx.clearRect(0, 0, W, H)
    const ys = history.filter((s) => !s.drill).map((s) => s[metric])
    const maxY = Math.max(1, baseline * 1.5, ...ys)
    const x = (i: number) => pad + (i / Math.max(1, ys.length - 1)) * (W - pad - 8)
    const y = (v: number) => H - pad + 6 - (v / maxY) * (H - pad - 8)

    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.fillStyle = 'rgba(230,232,236,0.6)'
    ctx.font = '11px system-ui, sans-serif'
    for (const t of [0, maxY / 2, maxY]) {
      ctx.beginPath(); ctx.moveTo(pad, y(t)); ctx.lineTo(W, y(t)); ctx.stroke()
      ctx.fillText(t.toFixed(t < 10 ? 1 : 0), 2, y(t) + 4)
    }

    ctx.setLineDash([5, 4])
    ctx.strokeStyle = 'rgba(255,120,120,0.8)'
    ctx.beginPath(); ctx.moveTo(pad, y(baseline)); ctx.lineTo(W, y(baseline)); ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = 'rgba(255,120,120,0.9)'
    ctx.fillText('random', W - 42, y(baseline) - 4)

    if (ys.length === 0) {
      ctx.fillStyle = 'rgba(230,232,236,0.5)'
      ctx.fillText('No episode finished yet', pad + 8, H / 2)
      return
    }
    ctx.fillStyle = 'rgba(120,200,255,0.35)'
    ys.forEach((v, i) => { ctx.beginPath(); ctx.arc(x(i), y(v), 2, 0, Math.PI * 2); ctx.fill() })
    const k = 20
    ctx.strokeStyle = 'rgb(120,200,255)'
    ctx.lineWidth = 2
    ctx.beginPath()
    ys.forEach((_, i) => {
      const win = ys.slice(Math.max(0, i - k + 1), i + 1)
      const m = win.reduce((a, b) => a + b, 0) / win.length
      if (i === 0) ctx.moveTo(x(i), y(m)); else ctx.lineTo(x(i), y(m))
    })
    ctx.stroke()
    ctx.lineWidth = 1
  }, [history, baseline, metric])

  return <canvas ref={ref} className="chart" width={420} height={160} />
}
