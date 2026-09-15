import { useEffect, useRef, useState } from 'react'
import type { BrainInfo, Frame, Mode, WorkerIn, WorkerOut } from './agent/protocol'
import { FlyScene } from './scene/FlyScene'
import { BoardCanvas } from './ui/BoardCanvas'
import { BrainPanel } from './ui/BrainPanel'
import { DecisionBars } from './ui/DecisionBars'
import { LearningChart } from './ui/LearningChart'
import { loadWeights, saveWeights } from './storage'
import { BrainLegend, BrainView, loadNeurons, type NeuronCloud } from './scene/BrainView'

type Status =
  | { phase: 'loading'; label: string; loaded: number; total: number }
  | { phase: 'ready' }
  | { phase: 'error'; message: string }

const AUTOSAVE_MS = 120_000

export function App() {
  const worker = useRef<Worker | null>(null)
  const [status, setStatus] = useState<Status>({ phase: 'loading', label: 'Iniciando', loaded: 0, total: 0 })
  const [info, setInfo] = useState<BrainInfo | null>(null)
  const [frame, setFrame] = useState<Frame | null>(null)
  const [shaping, setShaping] = useState(true)
  const [hint, setHint] = useState(30)
  const [metric, setMetric] = useState<'pieces' | 'lines' | 'linesSolo'>('pieces')
  const [notice, setNotice] = useState('')
  const [cloud, setCloud] = useState<NeuronCloud | null>(null)
  const activity = useRef<Uint8Array | null>(null)

  const send = (m: WorkerIn) => worker.current?.postMessage(m)

  useEffect(() => {
    const w = new Worker(new URL('./agent/agent.worker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    w.onmessage = async (ev: MessageEvent<WorkerOut>) => {
      const m = ev.data
      switch (m.type) {
        case 'progress':
          setStatus({ phase: 'loading', label: m.label, loaded: m.loaded, total: m.total })
          break
        case 'ready': {
          setInfo(m.info)
          setStatus({ phase: 'ready' })
          const saved = await loadWeights().catch(() => undefined)
          if (saved) {
            w.postMessage({ type: 'import', weights: saved } satisfies WorkerIn)
            setNotice(`Se cargó lo aprendido (${saved.history.length} episodios)`)
          }
          // ?modo=ver o ?modo=rapido arranca solo
          const auto = new URLSearchParams(location.search).get('modo')
          if (auto === 'ver' || auto === 'rapido') w.postMessage({ type: 'mode', mode: auto === 'ver' ? 'watch' : 'fast' } satisfies WorkerIn)
          break
        }
        case 'frame':
          activity.current = m.frame.activity
          setFrame(m.frame)
          break
        case 'weights':
          await saveWeights(m.weights)
          setNotice(`Guardado · ${new Date().toLocaleTimeString()}`)
          break
        case 'error':
          setStatus({ phase: 'error', message: m.message })
          break
      }
    }
    w.postMessage({ type: 'init' } satisfies WorkerIn)
    loadNeurons().then(setCloud).catch((e) => setNotice(String(e)))
    return () => w.terminate()
  }, [])

  const mode: Mode = frame?.mode ?? 'pause'
  useEffect(() => {
    if (mode === 'pause') return
    const id = setInterval(() => send({ type: 'export' }), AUTOSAVE_MS)
    return () => clearInterval(id)
  }, [mode])

  const setMode = (m: Mode) => send({ type: 'mode', mode: m })
  const d = frame?.decision ?? null
  const history = frame?.history ?? []

  return (
    <div className="app">
      <header>
        <div>
          <h1>Flytris</h1>
          <p className="subtitle">Una mosca de la fruta con su conectoma real aprendiendo Tetris</p>
        </div>
        <div className="controls">
          <button className={mode === 'watch' ? 'on' : ''} disabled={status.phase !== 'ready'} onClick={() => setMode('watch')}>▶ Ver</button>
          <button className={mode === 'fast' ? 'on' : ''} disabled={status.phase !== 'ready'} onClick={() => setMode('fast')}>⏩ Entrenar rápido</button>
          <button className={mode === 'pause' ? 'on' : ''} disabled={status.phase !== 'ready'} onClick={() => setMode('pause')}>⏸ Pausa</button>
          <label className="toggle">
            <input type="checkbox" checked={shaping} onChange={(e) => { setShaping(e.target.checked); send({ type: 'shaping', on: e.target.checked }) }} />
            Pistas (huecos/altura)
          </label>
          <label className="toggle" title="Fracción de piezas en las que un jugador clásico guía la pata de la mosca para enseñarle">
            🎓 Maestro
            <input type="range" min={0} max={100} value={hint} onChange={(e) => { const v = Number(e.target.value); setHint(v); send({ type: 'hint', rate: v / 100 }) }} />
            {hint}%
          </label>
          <button disabled={status.phase !== 'ready'} onClick={() => send({ type: 'export' })}>💾 Guardar</button>
          {notice && <span className="notice">{notice}</span>}
        </div>
      </header>

      {status.phase === 'loading' && (
        <div className="loading">
          <div>{status.label}…</div>
          {status.total > 0 && (
            <div className="progress"><span style={{ width: `${(100 * status.loaded) / status.total}%` }} /></div>
          )}
        </div>
      )}
      {status.phase === 'error' && <div className="error">{status.message}</div>}

      <main>
        <section className="scene panel">
          <FlyScene action={d?.action ?? null} pressSeq={frame?.totalDecisions ?? 0} cleared={d?.cleared ?? 0} />
          <div className="scene-caption">
            {mode === 'fast' ? `Entrenando · ${frame?.decisionsPerSecond.toFixed(0) ?? 0} decisiones/s` : 'Arrastra para girar la cámara'}
          </div>
        </section>

        <section className="game panel">
          <BoardCanvas frame={frame} />
          <div className="stats">
            <Stat label="Episodio" value={frame?.episode ?? 0} />
            <Stat label="Líneas (solas / con maestro)" value={`${frame?.linesSolo ?? 0} / ${(frame?.lines ?? 0) - (frame?.linesSolo ?? 0)}`} />
            <Stat label="Piezas" value={frame?.pieces ?? 0} />
            <Stat label="Recompensa" value={d ? d.reward.toFixed(2) : '—'} highlight={d ? (d.reward > 0 ? 'good' : d.reward < 0 ? 'bad' : undefined) : undefined} />
            <h3>¿Qué botón quiere pulsar?</h3>
            <DecisionBars decision={d} />
          </div>
        </section>

        <section className="brain-panel panel">
          <div className="row">
            <h3>El cerebro de la mosca, en vivo</h3>
            <span className="muted">{cloud ? `${cloud.n.toLocaleString()} neuronas en su posición real` : 'Cargando neuronas…'}</span>
          </div>
          <div className="brain-3d">
            <BrainView cloud={cloud} activity={activity} />
          </div>
          <BrainLegend />
          <BrainPanel decision={d} />
        </section>

        <section className="learning panel">
          <div className="row">
            <h3>Aprendizaje</h3>
            <select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>
              <option value="pieces">Piezas por episodio</option>
              <option value="lines">Líneas por episodio</option>
              <option value="linesSolo">Líneas sin maestro</option>
            </select>
          </div>
          <LearningChart history={history} baseline={info ? info.randomBaseline[metric === 'pieces' ? 'pieces' : 'lines'] : 0} metric={metric} />
          {info && (
            <p className="about">
              {info.neurons.toLocaleString()} neuronas y {info.connections.toLocaleString()} conexiones reales de FlyWire,
              simuladas como integrate-and-fire (Shiu et al. 2024). El tablero se proyecta en neuronas visuales columnares
              de la médula (Tm20, Tm4, Tm3); al limpiar una línea se estimulan sus neuronas de azúcar y dopamina, que modifican{' '}
              {info.plasticSynapses.toLocaleString()} sinapsis del cuerpo pedunculado. Una capa de lectura artificial
              ({info.readoutInputs} neuronas → 7 botones) aprende con la misma recompensa. De vez en cuando un "maestro"
              (jugador clásico) guía su pata para que vea cómo se limpia una línea y lo sienta como premio. El mapeo
              tablero→ojo y la lectura son simplificaciones; aprende despacio.
            </p>
          )}
        </section>
      </main>
    </div>
  )
}

function Stat({ label, value, highlight }: { label: string; value: string | number; highlight?: 'good' | 'bad' }) {
  return (
    <div className={`stat ${highlight ?? ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}
