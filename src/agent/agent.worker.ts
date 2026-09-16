/// <reference lib="webworker" />
import { parseBrainBin } from '../brain/lif'
import { FlyAgent, type DecisionResult } from './agent'
import { randomBaseline } from './baseline'
import type { ConnectomeIO } from './io'
import type { Frame, Mode, WorkerIn, WorkerOut } from './protocol'

const scope = self as unknown as DedicatedWorkerGlobalScope
const post = (m: WorkerOut) =>
  m.type === 'frame' ? scope.postMessage(m, [m.frame.activity.buffer]) : scope.postMessage(m)

let agent: FlyAgent | null = null
let mode: Mode = 'pause'
let timer: ReturnType<typeof setTimeout> | undefined
let last: DecisionResult | null = null
let total = 0
let rateCount = 0
let rateT0 = performance.now()
let dps = 0

async function fetchWithProgress(url: string, label: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status}). Did you run "npm run data"?`)
  const totalBytes = Number(res.headers.get('content-length') ?? 0)
  if (!res.body) return res.arrayBuffer()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    post({ type: 'progress', label, loaded, total: totalBytes })
  }
  const out = new Uint8Array(loaded)
  let off = 0
  for (const c of chunks) { out.set(c, off); off += c.length }
  return out.buffer
}

function makeFrame(): Frame {
  const a = agent!
  const e = a.engine
  const obs = e.getObservation()
  const shift = obs.ghostY - obs.pieceY
  const now = performance.now()
  if (now - rateT0 > 1000) {
    dps = (rateCount * 1000) / (now - rateT0)
    rateCount = 0
    rateT0 = now
  }
  return {
    mode,
    controlMode: a.opts.controlMode ?? 'micro',
    board: Array.from(obs.board),
    pieceCells: obs.pieceCells.filter(([r]) => r >= 0),
    ghostCells: obs.pieceCells.map(([r, c]) => [r + shift, c] as [number, number]).filter(([r]) => r >= 0),
    piece: obs.piece,
    decision: last,
    episode: a.episode,
    lines: e.lines,
    linesSolo: a.linesSolo,
    pieces: e.piecesPlaced,
    activity: mode === 'fast' ? new Uint8Array(0) : Uint8Array.from(a.net.counts, (c) => Math.min(255, c)),
    history: a.history.slice(-400),
    decisionsPerSecond: dps,
    totalDecisions: total,
  }
}

function decideOnce() {
  last = agent!.decide()
  total++
  rateCount++
}

let watchPaceMs = 280
let userThinkSteps = 2
let userDropSteps = 1

function loop() {
  timer = undefined
  if (!agent || mode === 'pause') return
  if (mode === 'watch') {
    const t0 = performance.now()
    decideOnce()
    post({ type: 'frame', frame: makeFrame() })
    const wait = watchPaceMs - (performance.now() - t0)
    timer = setTimeout(loop, Math.max(0, wait))
  } else {
    const t0 = performance.now()
    while (performance.now() - t0 < 200) decideOnce()
    post({ type: 'frame', frame: makeFrame() })
    // Breve pausa (5ms) para permitir que el GC y la cola de eventos del navegador respiren
    timer = setTimeout(loop, 5)
  }
}

function setMode(m: Mode) {
  mode = m
  if (timer !== undefined) { clearTimeout(timer); timer = undefined }
  if (agent) {
    if (m === 'fast') {
      agent.opts.thinkingSteps = 0
      agent.opts.dropSteps = 0
      agent.opts.instantPlacement = true
    } else {
      agent.opts.thinkingSteps = userThinkSteps
      agent.opts.dropSteps = userDropSteps
      agent.opts.instantPlacement = false
    }
    post({ type: 'frame', frame: makeFrame() })
  }
  loop()
}

scope.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data
  try {
    switch (msg.type) {
      case 'init': {
        const base = import.meta.env.BASE_URL
        const ioBuf = await fetchWithProgress(`${base}connectome/io.json`, 'Neuron annotations')
        const io = JSON.parse(new TextDecoder().decode(ioBuf)) as ConnectomeIO
        const bin = await fetchWithProgress(`${base}connectome/brain.bin`, 'Connectome (synapses)')
        post({ type: 'progress', label: 'Building the neural network', loaded: 0, total: 0 })
        agent = new FlyAgent(parseBrainBin(bin), io, {
          thinkingSteps: userThinkSteps,
          dropSteps: userDropSteps,
          ...msg.options,
        })
        const baseline = randomBaseline(30, agent.opts.windowMs, agent.opts.gravityMs)
        post({
          type: 'ready',
          info: {
            neurons: io.n,
            connections: io.nnz,
            plasticSynapses: agent.net.plasticCount,
            readoutInputs: agent.readout.nIn,
            source: io.source,
            randomBaseline: baseline,
          },
        })
        post({ type: 'frame', frame: makeFrame() })
        break
      }
      case 'mode':
        setMode(msg.mode)
        break
      case 'controlMode':
        if (agent) {
          agent.opts.controlMode = msg.mode
          post({ type: 'frame', frame: makeFrame() })
        }
        break
      case 'shaping':
        if (agent) agent.opts.shaping = msg.on
        break
      case 'hint':
        if (agent) agent.opts.hintRate = msg.rate
        break
      case 'shadow':
        if (agent) agent.opts.shadowTeacher = msg.strength
        break
      case 'speed':
        watchPaceMs = msg.paceMs
        userThinkSteps = msg.thinkSteps
        if (msg.dropSteps !== undefined) userDropSteps = msg.dropSteps
        if (agent && mode === 'watch') {
          agent.opts.thinkingSteps = userThinkSteps
          agent.opts.dropSteps = userDropSteps
        }
        break
      case 'export':
        if (agent) post({ type: 'weights', weights: agent.exportWeights() })
        break
      case 'import':
        if (agent) {
          if (!agent.importWeights(msg.weights)) console.warn('Saved weights do not match this brain; starting fresh')
          post({ type: 'frame', frame: makeFrame() })
        }
        break
      case 'reset':
        if (agent) {
          agent.resetBrain()
          post({ type: 'frame', frame: makeFrame() })
        }
        break
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
