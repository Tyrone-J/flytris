// Entrenamiento offline por imitación (DAgger): la mosca juega, en cada decisión se graba lo que ve su
// cerebro y la tecla/colocación que elegiría el maestro, y la capa de lectura se entrena en lote con
// Adam. En la primera vuelta conduce el maestro; en las siguientes conduce la mosca (ya entrenada) y
// el maestro solo etiqueta, para que aprenda a corregirse en los estados que ella misma provoca.
//
// Uso: npx vite-node scripts/imitate.ts --mode micro|macro [--pieces 600] [--iters 2] [--epochs 6] [--eval 12] [--drill 0.5]
// Salida: public/weights/<mode>.bin (la app lo carga sola al arrancar)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseBrainBin } from '../src/brain/lif'
import { FlyAgent } from '../src/agent/agent'
import { randomBaseline } from '../src/agent/baseline'
import type { ConnectomeIO } from '../src/agent/io'
import { serializeReadout } from '../src/agent/readout'
import { mulberry32 } from '../src/tetris/engine'

function arg(name: string, def: number): number {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? Number(process.argv[i + 1]) : def
}
const modeArg = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : 'micro'
const controlMode = modeArg === 'macro' ? 'macro' : 'micro'
const PIECES = arg('pieces', 600)
const ITERS = arg('iters', 2)
const EPOCHS = arg('epochs', 6)
const EVAL_EPISODES = arg('eval', 12)
const DRILL = arg('drill', 0.5)
const LR = arg('lr', 0.001)
const READ_INPUTS = arg('inputs', 1) === 1
const OUT_NAME = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null
const MAX_SAMPLES = arg('max-samples', 60000) // tope de muestras en memoria (las más antiguas se descartan)

const buf = readFileSync('public/connectome/brain.bin')
const data = parseBrainBin(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
const io = JSON.parse(readFileSync('public/connectome/io.json', 'utf8')) as ConnectomeIO
const agent = new FlyAgent(data, io, {
  seed: 1, controlMode, instantPlacement: controlMode === 'macro', thinkingSteps: 0, dropSteps: 0,
  hintRate: 1, shadowTeacher: 0, drillRate: DRILL, learnOnline: false, readInputs: READ_INPUTS,
})
const readout = agent.readout
console.log(`Modo ${controlMode} (lectura ${READ_INPUTS ? 'con' : 'sin'} neuronas visuales): ${readout.nIn} entradas → ${readout.hidden} ocultas + conv ${agent.mapShape.C}×${agent.mapShape.H}×${agent.mapShape.W} → ${readout.nOut} salidas`)

// ── datos (entradas dispersas) ──────────────────────────────────────────────
interface Sample { idx: Int32Array; val: Float32Array; y: number; valid: Uint8Array | null; soft: Float32Array | null; scores: Float32Array | null; map: Float32Array }
const SOFT_TAU = arg('tau', 0.3) // temperatura de las etiquetas suaves (unidades de puntuación del maestro)
const GOOD_MARGIN = 0.3 // una colocación es "buena" si su puntuación está a menos de esto de la mejor
const dataset: Sample[] = []
let lastValidation = ''
const allValid = controlMode === 'micro'
agent.recorder = (x, target, valid, scores, map) => {
  let n = 0
  for (let j = 0; j < x.length; j++) if (x[j] !== 0) n++
  const idx = new Int32Array(n), val = new Float32Array(n)
  let q = 0
  for (let j = 0; j < x.length; j++) if (x[j] !== 0) { idx[q] = j; val[q] = x[j]; q++ }
  let soft: Float32Array | null = null
  if (scores && SOFT_TAU > 0) {
    soft = new Float32Array(scores.length)
    let max = -Infinity
    for (const v of scores) if (v > max) max = v
    let sum = 0
    for (let a = 0; a < scores.length; a++) { soft[a] = scores[a] === -Infinity ? 0 : Math.exp((scores[a] - max) / SOFT_TAU); sum += soft[a] }
    for (let a = 0; a < scores.length; a++) soft[a] /= sum
  }
  dataset.push({ idx, val, y: target, valid: allValid ? null : Uint8Array.from(valid), soft, scores: scores ? Float32Array.from(scores) : null, map: Float32Array.from(map) })
}

function collect(pieces: number, label: string) {
  if (dataset.length > MAX_SAMPLES) dataset.splice(0, dataset.length - MAX_SAMPLES)
  const start = dataset.length
  const t0 = performance.now()
  let placed = 0
  let lastPieces = agent.engine.piecesPlaced
  while (placed < pieces) {
    const d = agent.decide()
    if (d.locked) placed++
    if (agent.engine.piecesPlaced < lastPieces) lastPieces = 0 // nueva partida
    lastPieces = agent.engine.piecesPlaced
  }
  const secs = (performance.now() - t0) / 1000
  console.log(`  ${label}: ${dataset.length - start} muestras de ${pieces} piezas en ${secs.toFixed(0)} s`)
}

function train(epochs: number) {
  readout.enableAdam()
  const rng = mulberry32(7)
  const n = dataset.length
  const nTest = Math.max(1, Math.floor(n * 0.1))
  const order = [...Array(n).keys()]
  for (let e = 0; e < epochs; e++) {
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]] }
    let ok = 0, seen = 0
    for (const i of order) {
      if (i < nTest) continue // los primeros nTest quedan fuera como validación
      const s = dataset[i]
      if (readout.trainSample(s.idx, s.val, s.idx.length, s.valid, s.y, LR, s.soft, s.map)) ok++
      seen++
    }
    let okTest = 0, goodTest = 0
    for (let i = 0; i < nTest; i++) {
      const s = dataset[i]
      const pred = readout.predict(s.idx, s.val, s.idx.length, s.valid, s.map)
      if (pred === s.y) okTest++
      if (s.scores) { let best = -Infinity; for (const v of s.scores) if (v > best) best = v; if (s.scores[pred] >= best - GOOD_MARGIN) goodTest++ }
      else if (pred === s.y) goodTest++
    }
    lastValidation = `${((100 * goodTest) / nTest).toFixed(0)}%`
    console.log(`  época ${e + 1}/${epochs}: acierto entrenamiento ${((100 * ok) / seen).toFixed(0)}%, validación exacta ${((100 * okTest) / nTest).toFixed(0)}%, validación "colocación buena" ${((100 * goodTest) / nTest).toFixed(0)}%`)
  }
  readout.disableAdam()
}

function evaluate(episodes: number) {
  agent.opts.hintRate = 0
  agent.opts.shadowTeacher = 0
  agent.opts.drillRate = 0
  agent.recorder = null
  agent.endEpisode()
  const from = agent.history.length
  let lines = 0, pieces = 0
  while (agent.history.length < from + episodes) {
    let n = 0
    const ep = agent.episode
    while (agent.episode === ep) { agent.decide(); if (++n >= 2500) agent.endEpisode() }
    const s = agent.history[agent.history.length - 1]
    lines += s.lines; pieces += s.pieces
    console.log(`  partida ${agent.history.length - from}/${episodes}: ${s.pieces} piezas, ${s.lines} líneas`)
  }
  return { lines: lines / episodes, pieces: pieces / episodes }
}

// ── bucle DAgger ────────────────────────────────────────────────────────────
console.log(`\nMaestro al azar de referencia (colocación aleatoria): ${randomBaseline(30, 100, 1000).pieces.toFixed(1)} piezas/partida`)
for (let it = 0; it < ITERS; it++) {
  console.log(`\nVuelta ${it + 1}/${ITERS}: ${it === 0 ? 'conduce el maestro' : 'conduce la mosca, el maestro etiqueta'}`)
  agent.opts.hintRate = it === 0 ? 1 : 0
  agent.opts.drillRate = DRILL
  collect(PIECES, 'recogida')
  console.log(`  entrenando con ${dataset.length} muestras`)
  train(EPOCHS)
}

mkdirSync('public/weights', { recursive: true })
const out = OUT_NAME ?? `public/weights/${controlMode}.bin`
writeFileSync(out, Buffer.from(serializeReadout(readout.getWeights())))
console.log(`\nPesos guardados en ${out}`)

// Manifest para el selector de moscas de la app (solo si el archivo está en public/weights/).
if (out.replace(/\\/g, '/').startsWith('public/weights/')) {
  const manifestPath = 'public/weights/manifest.json'
  const list: { file: string; mode: string; date?: string; note?: string }[] = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : []
  const entry = { file: basename(out), mode: controlMode, date: new Date().toISOString().slice(0, 16).replace('T', ' '), note: `${PIECES}×${ITERS} pieces, val. ${lastValidation}` }
  const i = list.findIndex((e) => e.file === entry.file)
  if (i >= 0) list[i] = entry; else list.push(entry)
  writeFileSync(manifestPath, JSON.stringify(list, null, 2))
}

// Liberar las muestras (con 100k+ son varios GB) antes de evaluar, si no la máquina se queda sin RAM.
dataset.length = 0
console.log(`\nEvaluación sin maestro ni ejercicios (${EVAL_EPISODES} partidas)…`)
const r = evaluate(EVAL_EPISODES)
console.log(`  ${r.lines.toFixed(2)} líneas y ${r.pieces.toFixed(1)} piezas por partida`)
