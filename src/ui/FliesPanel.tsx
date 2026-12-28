import { useEffect, useState } from 'react'
import type { ControlMode } from '../agent/protocol'
import { deleteFly, listFlies, type FlySummary } from '../storage'

/** Pesos preentrenados disponibles en public/weights/ (lo genera scripts/imitate.ts). */
export interface PretrainedEntry {
  file: string
  mode: ControlMode
  date?: string
  note?: string
}

interface Props {
  currentMode: ControlMode
  currentEpisode: number
  onSaveAs: (name: string) => void
  onLoadSaved: (name: string) => void
  onLoadPretrained: (file: string) => void
  onClose: () => void
}

export function FliesPanel({ currentMode, currentEpisode, onSaveAs, onLoadSaved, onLoadPretrained, onClose }: Props) {
  const [flies, setFlies] = useState<FlySummary[]>([])
  const [pretrained, setPretrained] = useState<PretrainedEntry[]>([])
  const [name, setName] = useState('')

  const refresh = () => listFlies().then(setFlies).catch(() => setFlies([]))
  useEffect(() => {
    refresh()
    fetch(`${import.meta.env.BASE_URL}weights/manifest.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((list: PretrainedEntry[]) => setPretrained(Array.isArray(list) ? list : []))
      .catch(() => setPretrained([]))
  }, [])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <h3>Flies</h3>
          <button onClick={onClose}>✕ Close</button>
        </div>

        <h3>Save the current fly</h3>
        <div className="controls" style={{ marginBottom: 14 }}>
          <input
            type="text"
            placeholder="Name, e.g. Overnight placement"
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--line)', background: '#0d1016', color: 'var(--text)', minWidth: 240 }}
          />
          <button
            disabled={!name.trim()}
            onClick={() => { onSaveAs(name.trim()); setName(''); setTimeout(refresh, 400) }}
          >
            💾 Save as
          </button>
          <span className="muted">Current: {currentMode === 'macro' ? 'Placement' : 'Free keys'} mode · episode {currentEpisode}</span>
        </div>

        <h3>Saved in this browser</h3>
        {flies.length === 0 && <p className="muted">No saved flies yet. Training progress is also autosaved as "latest".</p>}
        <div className="fly-list" style={{ marginBottom: 14 }}>
          {flies.map((f) => (
            <div key={f.name} className="fly-row">
              <div>
                <div>🪰 {f.name}</div>
                <div className="meta">{f.mode === 'macro' ? 'Placement' : 'Free keys'} · {f.episodes} episodes · {new Date(f.savedAt).toLocaleString()}</div>
              </div>
              <button onClick={() => onLoadSaved(f.name)}>Load</button>
              <button className="danger-btn" onClick={() => { if (window.confirm(`Delete "${f.name}"?`)) deleteFly(f.name).then(refresh) }}>Delete</button>
              <span />
            </div>
          ))}
        </div>

        <h3>Pretrained (offline imitation)</h3>
        {pretrained.length === 0 && (
          <p className="muted">No manifest found. Files in public/weights/ named micro.bin / macro.bin are still loaded automatically at startup.</p>
        )}
        <div className="fly-list">
          {pretrained.map((p) => (
            <div key={p.file} className="fly-row">
              <div>
                <div>📥 {p.file}</div>
                <div className="meta">{p.mode === 'macro' ? 'Placement' : 'Free keys'}{p.date ? ` · ${p.date}` : ''}{p.note ? ` · ${p.note}` : ''}</div>
              </div>
              <button onClick={() => onLoadPretrained(p.file)}>Load</button>
              <span />
              <span />
            </div>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          Loading a fly replaces the readout of its control mode. Autosave keeps writing to "latest"; use "Save as" to keep a fly you
          like before training another one.
        </p>
      </div>
    </div>
  )
}
