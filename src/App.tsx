import { useEffect, useRef, useState } from 'react'
import type { BrainInfo, ControlMode, Frame, Mode, WorkerIn, WorkerOut } from './agent/protocol'
import { FlyScene } from './scene/FlyScene'
import { BoardCanvas } from './ui/BoardCanvas'
import { BrainPanel } from './ui/BrainPanel'
import { BrainStats } from './ui/BrainStats'
import { ColumnBars, FlySays } from './ui/DecisionBars'
import { LearningChart } from './ui/LearningChart'
import { clearWeights, loadFly, loadWeights, saveFly, saveWeights } from './storage'
import { DrillMapsPanel } from './ui/DrillMaps'
import { FliesPanel } from './ui/FliesPanel'
import { DRILL_MAPS, RANDOM_DRILL } from './agent/drills'
import { BrainLegend, BrainView, loadNeurons, type NeuronCloud } from './scene/BrainView'
import { sound } from './sound'

type Status =
  | { phase: 'loading'; label: string; loaded: number; total: number }
  | { phase: 'ready' }
  | { phase: 'error'; message: string }

const AUTOSAVE_MS = 45_000
const EMPTY_ACTIVITY = new Uint8Array(0)

export function App() {
  const [controlMode, setControlMode] = useState<ControlMode>('micro')
  const worker = useRef<Worker | null>(null)
  const lastSavedEpisode = useRef(0)
  const [status, setStatus] = useState<Status>({ phase: 'loading', label: 'Starting', loaded: 0, total: 0 })
  const [info, setInfo] = useState<BrainInfo | null>(null)
  const [frame, setFrame] = useState<Frame | null>(null)
  const [shaping, setShaping] = useState(true)
  const [hint, setHint] = useState(30)
  const [shadow, setShadow] = useState(30)
  const [drill, setDrill] = useState(40)
  const [drillMaps, setDrillMaps] = useState<number[]>([RANDOM_DRILL, ...DRILL_MAPS.map((_, i) => i)])
  const [showMaps, setShowMaps] = useState(false)
  const [showFlies, setShowFlies] = useState(false)
  const [metric, setMetric] = useState<'pieces' | 'lines' | 'linesSolo'>('pieces')
  const [pace, setPace] = useState(280)
  const [thinkSteps, setThinkSteps] = useState(2)
  const [soundOn, setSoundOn] = useState(sound.isEnabled())
  const [notice, setNotice] = useState('')
  const [cloud, setCloud] = useState<NeuronCloud | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const activity = useRef<Uint8Array | null>(null)

  const send = (m: WorkerIn) => worker.current?.postMessage(m)
  const updateSpeed = (newPace: number, newThink: number) => {
    setPace(newPace)
    setThinkSteps(newThink)
    send({ type: 'speed', paceMs: newPace, thinkSteps: newThink })
  }
  const toggleSound = () => {
    setSoundOn(sound.toggle())
  }

  useEffect(() => {
    sound.loadSounds().catch(() => {})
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
            setNotice(`Loaded what it had learned in this browser (${saved.history.length} episodes) · open 🪰 Flies to load a saved or pretrained fly`)
          }
          // ?mode=watch or ?mode=fast starts by itself
          const auto = new URLSearchParams(location.search).get('mode') ?? new URLSearchParams(location.search).get('modo')
          if (auto === 'watch' || auto === 'ver') w.postMessage({ type: 'mode', mode: 'watch' } satisfies WorkerIn)
          if (auto === 'fast' || auto === 'rapido') w.postMessage({ type: 'mode', mode: 'fast' } satisfies WorkerIn)
          // ?fs=1 abre directamente la disposición de pantalla completa
          if (new URLSearchParams(location.search).get('fs') === '1') setFullscreen(true)
          break
        }
        case 'frame':
          if (m.frame.activity.length > 0) {
            activity.current = m.frame.activity
          }
          // La actividad (50 KB por fotograma) no entra en el estado de React: en desarrollo React clona
          // las props en performance.measure y acababa en "out of memory".
          setFrame({ ...m.frame, activity: EMPTY_ACTIVITY })
          if (m.frame.controlMode && m.frame.controlMode !== controlMode) {
            setControlMode(m.frame.controlMode)
          }
          // Autoguardado frecuente cada 25 episodios para que nunca se pierda progreso
          if (m.frame.episode > 0 && m.frame.episode - lastSavedEpisode.current >= 25) {
            lastSavedEpisode.current = m.frame.episode
            w.postMessage({ type: 'export' } satisfies WorkerIn)
          }
          if (m.frame.mode === 'watch' && m.frame.decision) {
            const dec = m.frame.decision
            if (dec.gameOver) {
              sound.playTopOut()
            } else if (dec.cleared > 0) {
              sound.playClear(dec.cleared)
            } else if (dec.locked || dec.action === 'hardDrop') {
              sound.playLock()
            } else if (dec.action === 'rotateCW' || dec.action === 'rotateCCW') {
              sound.playRotate()
            } else if (dec.action === 'left' || dec.action === 'right') {
              sound.playMove()
            }
          }
          break
        case 'weights':
          if (m.saveAs) {
            await saveFly(m.saveAs, m.weights)
            setNotice(`Fly "${m.saveAs}" saved`)
          } else {
            await saveWeights(m.weights)
            setNotice(`Saved · ${new Date().toLocaleTimeString()}`)
          }
          break
        case 'notice':
          setNotice(m.message)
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

  // Pantalla completa: clase CSS + API del navegador (si la hay). Esc o el botón ✕ salen.
  const enterFullscreen = () => {
    setFullscreen(true)
    document.documentElement.requestFullscreen?.().catch(() => {})
  }
  const exitFullscreen = () => {
    setFullscreen(false)
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
  }
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') exitFullscreen() }
    const onChange = () => { if (!document.fullscreenElement) setFullscreen(false) }
    window.addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onChange)
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('fullscreenchange', onChange) }
  }, [fullscreen])

  const mode: Mode = frame?.mode ?? 'pause'
  useEffect(() => {
    if (mode === 'pause') return
    const id = setInterval(() => send({ type: 'export' }), AUTOSAVE_MS)
    return () => clearInterval(id)
  }, [mode])

  const setMode = (m: Mode) => send({ type: 'mode', mode: m })
  const d = frame?.decision ?? null
  const history = frame?.history ?? []
  const ready = status.phase === 'ready'

  return (
    <div className={`app ${fullscreen ? 'fs' : ''}`}>
      {fullscreen && (
        <div className="fs-bar">
          <button className={mode === 'watch' ? 'on' : ''} disabled={!ready} onClick={() => setMode('watch')}>▶</button>
          <button className={mode === 'fast' ? 'on' : ''} disabled={!ready} onClick={() => setMode('fast')}>⚡</button>
          <button className={mode === 'pause' ? 'on' : ''} disabled={!ready} onClick={() => setMode('pause')}>⏸</button>
          <button disabled={!ready} onClick={() => send({ type: 'restart', map: 'same' })} title="Restart the current game / map">↺</button>
          <button disabled={!ready} onClick={() => setShowMaps(true)} title="Training maps">🗺️</button>
          <button onClick={exitFullscreen} title="Exit fullscreen (Esc)">✕ Exit</button>
        </div>
      )}
      <header>
        <div>
          <h1>Flytris</h1>
          <p className="subtitle">A fruit fly learning Tetris with its real connectome</p>
        </div>
        <div className="controls">
          <button className={mode === 'watch' ? 'on' : ''} disabled={!ready} onClick={() => setMode('watch')}>▶ Watch</button>
          <button
            className={mode === 'fast' ? 'on' : ''}
            disabled={!ready}
            onClick={() => setMode('fast')}
            title="Fast training: no animation, the brain runs as fast as it can"
          >
            ⚡ Train fast
          </button>
          <button className={mode === 'pause' ? 'on' : ''} disabled={!ready} onClick={() => setMode('pause')}>⏸ Pause</button>
          <div className="btn-group" title="How the fly controls the game">
            <button
              className={controlMode === 'micro' ? 'on' : ''}
              disabled={!ready}
              onClick={() => {
                setControlMode('micro')
                send({ type: 'controlMode', mode: 'micro' })
              }}
              title="Free keys: every 100 ms the fly's brain picks one of the 7 buttons. The most authentic mode; learns slower."
            >
              🎮 Free keys
            </button>
            <button
              className={controlMode === 'macro' ? 'on' : ''}
              disabled={!ready}
              onClick={() => {
                setControlMode('macro')
                send({ type: 'controlMode', mode: 'macro' })
              }}
              title="Placement: the brain decides column and rotation once per piece, then the fly presses the keys to get there. Learns faster."
            >
              🧠 Placement
            </button>
          </div>
          <label className="toggle">
            <input type="checkbox" checked={shaping} onChange={(e) => { setShaping(e.target.checked); send({ type: 'shaping', on: e.target.checked }) }} />
            Hints (holes/height)
          </label>
          <label className="toggle" title="Share of pieces where a classic Tetris player guides the fly's leg to teach it">
            🎓 Teacher
            <input type="range" min={0} max={100} value={hint} onChange={(e) => { const v = Number(e.target.value); setHint(v); send({ type: 'hint', rate: v / 100 }) }} />
            {hint}%
          </label>
          <label className="toggle" title="Drills: share of games that start with an almost-full board where one or two pieces clear a line. Reward arrives every few pieces instead of every thirty.">
            🏋️ Drills
            <input type="range" min={0} max={100} value={drill} onChange={(e) => { const v = Number(e.target.value); setDrill(v); send({ type: 'drill', rate: v / 100 }) }} />
            {drill}%
          </label>
          <button onClick={() => setShowMaps(true)} title="Choose the training maps (gray blocks) the fly practices on, or start one now">🗺️ Training maps ({drillMaps.length})</button>
          <button disabled={!ready} onClick={() => send({ type: 'restart', map: 'same' })} title="Restart the current game (same training map if it was one). Does not count in the learning chart.">↺ Restart map</button>
          <button disabled={!ready} onClick={() => setShowFlies(true)} title="Save the current fly with a name, or load a saved / pretrained fly">🪰 Flies</button>
          {controlMode === 'micro' && (
            <label className="toggle" title="Background teacher (free keys only): on every key press the fly gets a weak nudge toward the key a classic player would press, even outside lessons. Speeds up learning a lot; 0% = pure reward learning.">
              🫥 Background
              <input type="range" min={0} max={100} value={shadow} onChange={(e) => { const v = Number(e.target.value); setShadow(v); send({ type: 'shadow', strength: v / 100 }) }} />
              {shadow}%
            </label>
          )}
          <label className="toggle" title="Base pace in Watch mode. The fly is not metronomic: it pauses to think when a new piece appears, hesitates when unsure of a key, rests after dropping and celebrates a line.">
            ⏱ Pace
            <input
              type="range"
              min={100}
              max={600}
              step={20}
              value={pace}
              onChange={(e) => updateSpeed(Number(e.target.value), thinkSteps)}
            />
            {pace}ms
          </label>
          <label className="toggle" title="Deliberation time for the fly when a new piece appears">
            🧠 Think
            <select
              value={thinkSteps}
              onChange={(e) => updateSpeed(pace, Number(e.target.value))}
            >
              <option value={1}>Brief (1x)</option>
              <option value={2}>Normal (2x)</option>
              <option value={4}>Thoughtful (4x)</option>
              <option value={6}>Deep (6x)</option>
            </select>
          </label>
          <button
            className={soundOn ? 'on' : ''}
            onClick={toggleSound}
            title="Efectos de sonido estilo TETR.IO / Tetris (girar, mover, bloquear, limpiar línea)"
          >
            {soundOn ? '🔊 Audio' : '🔇 Muted'}
          </button>
          <button disabled={!ready} onClick={() => send({ type: 'export' })}>💾 Save</button>
          <button onClick={enterFullscreen} title="Fullscreen: big 3D fly, board on the right, live brain below it">⛶ Fullscreen</button>
          <button
            className="danger-btn"
            disabled={!ready}
            onClick={async () => {
              if (window.confirm('¿Reiniciar el aprendizaje de la mosca desde cero? Se borrarán los pesos guardados y el historial para comenzar un entrenamiento limpio.')) {
                await clearWeights().catch(() => {})
                lastSavedEpisode.current = 0
                send({ type: 'reset' })
                setNotice('Cerebro reiniciado a estado virgen')
              }
            }}
            title="Reiniciar cerebro a 0 (borra pesos acumulados e historial de IndexedDB)"
          >
            🔄 Reset
          </button>
          {notice && <span className="notice">{notice}</span>}
        </div>
      </header>

      {showMaps && (
        <DrillMapsPanel
          enabled={drillMaps}
          onChange={(maps) => { setDrillMaps(maps); send({ type: 'drill', rate: drill / 100, maps }) }}
          onPlay={(i) => { send({ type: 'restart', map: i }); setShowMaps(false); if (mode === 'pause') setMode('watch') }}
          onClose={() => setShowMaps(false)}
        />
      )}
      {showFlies && (
        <FliesPanel
          currentMode={controlMode}
          currentEpisode={frame?.episode ?? 0}
          onSaveAs={(name) => send({ type: 'saveAs', name })}
          onLoadSaved={async (name) => {
            const rec = await loadFly(name).catch(() => undefined)
            if (!rec) { setNotice(`Could not load "${name}"`); return }
            await clearWeights().catch(() => {})
            lastSavedEpisode.current = 0
            send({ type: 'import', weights: rec.weights })
            setNotice(`Fly "${name}" loaded (${rec.mode === 'macro' ? 'Placement' : 'Free keys'})`)
            setShowFlies(false)
          }}
          onLoadPretrained={async (file) => {
            await clearWeights().catch(() => {})
            lastSavedEpisode.current = 0
            send({ type: 'loadPretrained', file })
            setShowFlies(false)
          }}
          onClose={() => setShowFlies(false)}
        />
      )}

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
          <FlyScene action={d?.action ?? null} pressSeq={frame?.totalDecisions ?? 0} cleared={d?.cleared ?? 0} frame={frame} />
          <div className="scene-caption">
            {mode === 'fast' ? `⚡ Turbo Training · ${frame?.decisionsPerSecond.toFixed(0) ?? 0} pieces/s` : 'Drag to rotate the camera'}
          </div>
        </section>

        <section className="game panel">
          <div className="stats">
            <FlySays decision={d} />
            <h3>{controlMode === 'micro' ? 'Which button does it want?' : 'Where does it want the piece?'}</h3>
            <ColumnBars decision={d} />
            <Stat label="Episode" value={frame?.episode ?? 0} />
            <Stat label="Lines (solo / teacher)" value={`${frame?.linesSolo ?? 0} / ${(frame?.lines ?? 0) - (frame?.linesSolo ?? 0)}`} />
            <Stat label="Pieces" value={frame?.pieces ?? 0} />
            <Stat label="Reward (last piece)" value={d ? d.reward.toFixed(2) : '—'} />
            <Stat label="Feeling" value={d ? (d.feeling > 0.1 ? '🍬 sugar ' : d.feeling < -0.1 ? '🤢 bitter ' : '· ') + d.feeling.toFixed(2) : '—'} highlight={d ? (d.feeling > 0.1 ? 'good' : d.feeling < -0.1 ? 'bad' : undefined) : undefined} />
          </div>
          <BoardCanvas frame={frame} cell={fullscreen ? 48 : 32} />
        </section>

        <section className="brain-panel panel">
          <div className="row">
            <h3>The fly's brain, live</h3>
            <span className="muted">{cloud ? `${cloud.n.toLocaleString()} neurons in their real positions` : 'Loading neurons…'}</span>
          </div>
          <div className="brain-3d">
            <BrainView cloud={cloud} activity={activity} />
          </div>
          <BrainStats decision={d} />
          <BrainLegend />
          <BrainPanel decision={d} />
        </section>

        <section className="learning panel">
          <div className="row">
            <h3>Learning</h3>
            <select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}>
              <option value="pieces">Pieces per episode</option>
              <option value="lines">Lines per episode</option>
              <option value="linesSolo">Lines without the teacher</option>
            </select>
          </div>
          <LearningChart history={history} baseline={info ? info.randomBaseline[metric === 'pieces' ? 'pieces' : 'lines'] : 0} metric={metric} />
          {info && (
            <p className="about">
              {info.neurons.toLocaleString()} real neurons and {info.connections.toLocaleString()} connections from FlyWire, simulated
              as integrate-and-fire (Shiu et al. 2024). The board is projected onto columnar visual neurons of the medulla
              (Tm20, Tm4, Tm3); clearing a line stimulates its sugar and reward-dopamine (PAM) neurons, making a hole or topping out its bitter and punishment-dopamine (PPL1) neurons; both modify{' '}
              {info.plasticSynapses.toLocaleString()} mushroom-body synapses. A normal piece feels like nothing; holes taste bitter, lines taste sweet. Every 100 ms an artificial readout layer
              (the activity of {info.readoutInputs.toLocaleString()} neurons → 7 buttons) turns the brain's spikes into a key press, and learns from the same reward
              (in Placement mode it decides column and rotation once per piece instead). Now and then a "teacher" (classic Tetris player) shows it where the piece should go
              so it sees how a line is cleared and feels it as a reward. The board→eye mapping and the readout are
              simplifications; it learns slowly.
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
