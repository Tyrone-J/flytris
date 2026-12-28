// ¿Aprendería mejor la mosca con el cerebro completo (138k neuronas) que con el subconjunto de 50k?
// Mide lo que importa para la capa de lectura: cuánta información sobre el tablero llevan los spikes de
// las neuronas de salida (DN + MBON + VPN). Para N tableros aleatorios se calcula el vector de features de
// cada cerebro y se entrena una regresión logística que prediga la columna que elegiría el maestro;
// se compara la precisión en tableros nuevos. También mide el coste por ventana de 100 ms.
//
// Uso: python scripts/build_connectome.py --max-neurons 999999 --out data/full
//      npx vite-node scripts/compare-brains.ts [--states 240]

import { readFileSync } from 'node:fs'
import { LifNetwork, parseBrainBin } from '../src/brain/lif'
import { VisualEncoder } from '../src/agent/encoder'
import type { ConnectomeIO } from '../src/agent/io'
import { bestPlacement, listPlacements, teacherAction } from '../src/agent/planner'
import { BOARD_COLS, TetrisEngine, mulberry32, type Observation } from '../src/tetris/engine'

function arg(name: string, def: number): number {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? Number(process.argv[i + 1]) : def
}
const N_STATES = arg('states', 240)
const WINDOW_MS = arg('window', 100)
const ON_HZ = arg('on', 80)
const strArg = (name: string, def: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : def }
/** 'out' = DN+MBON+VPN (lo que usa la mosca hoy); 'all' = todas las neuronas menos las de entrada visual. */
const READOUT = strArg('readout', 'out')
const DIRS = strArg('dirs', 'public/connectome,data/full').split(',')
/** Qué predecir: 'col' columna del maestro (10 clases), 'piece' tipo de pieza (7), 'side' mitad más alta (2). */
const LABEL = strArg('label', 'col')
const PIECES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z']
function labelOf(obs: Observation, bestX: number): number {
  if (LABEL === 'piece') return PIECES.indexOf(obs.piece)
  if (LABEL === 'side') {
    let left = 0, right = 0
    for (let r = 0; r < 20; r++) for (let c = 0; c < BOARD_COLS; c++) if (obs.board[r * BOARD_COLS + c]) (c < 5 ? left++ : right++)
    return left > right ? 0 : 1
  }
  return Math.min(BOARD_COLS - 1, Math.max(0, bestX + 1))
}
const N_CLASSES = LABEL === 'piece' ? 7 : LABEL === 'side' ? 2 : BOARD_COLS

// ── Tableros de prueba: partidas jugadas con colocaciones al azar, una foto por pieza nueva ──
interface Sample { obs: Observation; label: number }
function makeSamples(n: number): Sample[] {
  const rng = mulberry32(123)
  const engine = new TetrisEngine({ gravityMs: 1000, rng })
  const out: Sample[] = []
  while (out.length < n) {
    if (engine.gameOver) engine.reset()
    const best = bestPlacement(engine)
    if (!best) { engine.reset(); continue }
    // etiqueta: columna del maestro (0..9)
    const obs = engine.getObservation()
    out.push({ obs, label: labelOf(obs, best.x) })
    // jugar una colocación al azar para variar el tablero
    const ps = listPlacements(engine)
    const plan = ps[Math.floor(rng() * ps.length)]
    for (let k = 0; k < 20; k++) {
      const a = teacherAction(engine, plan)
      engine.applyAction(a)
      if (a === 'hardDrop') break
    }
  }
  return out
}

function loadBrain(dir: string) {
  const buf = readFileSync(`${dir}/brain.bin`)
  const data = parseBrainBin(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
  const io = JSON.parse(readFileSync(`${dir}/io.json`, 'utf8')) as ConnectomeIO
  return { data, io }
}

function features(dir: string, samples: Sample[]) {
  const { data, io } = loadBrain(dir)
  const net = new LifNetwork(data)
  const enc = new VisualEncoder(io, { on: ON_HZ, off: 0 })
  const inputs = new Set<number>()
  for (const g of Object.values(io.retinas)) for (const row of g) for (const cell of row) for (const i of cell) inputs.add(i)
  // 'raw' = todo el cerebro incluidas las neuronas visuales de entrada
  const idx = READOUT === 'raw'
    ? Int32Array.from({ length: data.n }, (_, i) => i)
    : READOUT === 'all'
    ? Int32Array.from({ length: data.n }, (_, i) => i).filter((i) => !inputs.has(i))
    : Int32Array.from(new Set([...io.groups.DN, ...io.groups.MBON, ...(io.groups.VPN ?? [])]))
  const X: Float32Array[] = []
  const t0 = performance.now()
  for (const s of samples) {
    net.resetState()
    net.inputRate.fill(0)
    net.seed(7)
    enc.encode(s.obs, net.inputRate)
    net.resetCounts()
    net.run(WINDOW_MS)
    const f = new Float32Array(idx.length)
    let norm = 0
    for (let j = 0; j < idx.length; j++) { f[j] = Math.log1p(net.counts[idx[j]]); norm += f[j] * f[j] }
    norm = Math.sqrt(norm) || 1
    for (let j = 0; j < idx.length; j++) f[j] /= norm
    X.push(f)
  }
  const msPerWindow = (performance.now() - t0) / samples.length
  // neuronas de lectura que disparan en algún tablero
  const active = new Uint8Array(idx.length)
  for (const f of X) for (let j = 0; j < f.length; j++) if (f[j] > 0) active[j] = 1
  const nActive = active.reduce((a, b) => a + b, 0)
  return { X, nIn: idx.length, nActive, msPerWindow, neurons: data.n, synapses: data.nnz }
}

/** Regresión logística multinomial por SGD; devuelve precisión en test. */
function fitAndTest(X: Float32Array[], y: number[], nClasses: number, split: number, epochs = 60, lr = 0.5) {
  const nIn = X[0].length
  const W = new Float32Array(nClasses * nIn)
  const b = new Float32Array(nClasses)
  const probs = new Float32Array(nClasses)
  const forward = (x: Float32Array) => {
    let max = -Infinity
    for (let c = 0; c < nClasses; c++) {
      let s = b[c]
      const row = c * nIn
      for (let j = 0; j < nIn; j++) s += W[row + j] * x[j]
      probs[c] = s
      if (s > max) max = s
    }
    let sum = 0
    for (let c = 0; c < nClasses; c++) { probs[c] = Math.exp(probs[c] - max); sum += probs[c] }
    for (let c = 0; c < nClasses; c++) probs[c] /= sum
  }
  const order = [...Array(split).keys()]
  const rng = mulberry32(5)
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
    for (const i of order) {
      forward(X[i])
      for (let c = 0; c < nClasses; c++) {
        const g = lr * ((c === y[i] ? 1 : 0) - probs[c])
        b[c] += g
        const row = c * nIn
        const x = X[i]
        for (let j = 0; j < nIn; j++) W[row + j] += g * x[j]
      }
    }
  }
  const acc = (from: number, to: number) => {
    let ok = 0
    for (let i = from; i < to; i++) { forward(X[i]); let best = 0; for (let c = 1; c < nClasses; c++) if (probs[c] > probs[best]) best = c; if (best === y[i]) ok++ }
    return ok / (to - from)
  }
  return { train: acc(0, split), test: acc(split, X.length) }
}

const samples = makeSamples(N_STATES)
const y = samples.map((s) => s.label)
const split = Math.floor(N_STATES * 0.75)
const counts = Array(BOARD_COLS).fill(0)
for (const l of y) counts[l]++
const majority = Math.max(...counts) / y.length
console.log(`${N_STATES} tableros; predecir la columna del maestro (10 clases). Acierto por clase mayoritaria: ${(majority * 100).toFixed(0)}%\n`)

console.log(`lectura=${READOUT}, entrada visual ${ON_HZ} Hz, ventana ${WINDOW_MS} ms
`)
for (const dir of DIRS) {
  const name = dir
  try {
    const f = features(dir, samples)
    const r = fitAndTest(f.X, y, N_CLASSES, split)
    console.log(`${name}: ${f.neurons} neuronas, ${f.synapses} sinapsis`)
    console.log(`  lectura: ${f.nIn} neuronas, ${f.nActive} disparan en algún tablero`)
    console.log(`  coste: ${f.msPerWindow.toFixed(0)} ms por ventana de ${WINDOW_MS} ms`)
    console.log(`  acierto '${LABEL}': entrenamiento ${(r.train * 100).toFixed(0)}%, tableros nuevos ${(r.test * 100).toFixed(0)}%\n`)
  } catch (e) {
    console.log(`${name}: no disponible (${(e as Error).message})\n`)
  }
}
