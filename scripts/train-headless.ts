// Entrena la mosca sin interfaz y la compara con pulsar botones al azar.
// Uso: npm run train -- --episodes 20 --max-decisions 3000

import { readFileSync } from 'node:fs'
import { parseBrainBin } from '../src/brain/lif'
import { DEFAULT_AGENT, FlyAgent } from '../src/agent/agent'
import { randomBaseline } from '../src/agent/baseline'
import type { ConnectomeIO } from '../src/agent/io'
import { deserializeReadout } from '../src/agent/readout'

function arg(name: string, def: number): number {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? Number(process.argv[i + 1]) : def
}

const episodes = arg('episodes', 10)
const maxDecisions = arg('max-decisions', 3000)
const seed = arg('seed', 1)
const modeArg = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : undefined
const controlMode = modeArg === 'macro' ? 'macro' : 'micro'

const buf = readFileSync('public/connectome/brain.bin')
const data = parseBrainBin(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
const io = JSON.parse(readFileSync('public/connectome/io.json', 'utf8')) as ConnectomeIO

const agent = new FlyAgent(data, io, { seed, controlMode, instantPlacement: true, thinkingSteps: 0, dropSteps: 0, drillRate: arg('drill', 0) / 100 })
const loadPath = process.argv.includes('--load') ? process.argv[process.argv.indexOf('--load') + 1] : null
if (loadPath) {
  const lb = readFileSync(loadPath)
  const ok = agent.importReadout(deserializeReadout(lb.buffer.slice(lb.byteOffset, lb.byteOffset + lb.byteLength)))
  console.log(`Pesos preentrenados ${loadPath}: ${ok ? 'cargados' : 'NO encajan'}`)
}
console.log(`Modo de control: ${controlMode}`)
console.log(`Cerebro: ${data.n} neuronas, ${data.nnz} conexiones, ${agent.net.plasticCount} sinapsis KC→MBON plásticas, ${agent.readout.nIn} entradas a la lectura`)

const base = randomBaseline(50, agent.opts.windowMs, agent.opts.gravityMs, maxDecisions)
console.log(`Azar: ${base.lines.toFixed(2)} líneas, ${base.pieces.toFixed(1)} piezas por episodio\n`)
const hint = arg('hint', DEFAULT_AGENT.hintRate * 100) / 100
agent.opts.hintRate = hint
const shadow = arg('shadow', DEFAULT_AGENT.shadowTeacher * 100) / 100
agent.opts.shadowTeacher = shadow
console.log(`Maestro guía el ${(hint * 100).toFixed(0)}% de las piezas; maestro de fondo ${(shadow * 100).toFixed(0)}%\n`)
console.log('episodio  líneas  solas  piezas  decisiones  recompensa  ms/decisión')

const t0 = performance.now()
let decisions = 0
while (agent.history.length < episodes) {
  const ep = agent.episode
  const tEp = performance.now()
  let n = 0
  while (agent.episode === ep) {
    agent.decide()
    n++
    decisions++
    if (n >= maxDecisions) agent.endEpisode()
  }
  const s = agent.history[agent.history.length - 1]
  const msPer = (performance.now() - tEp) / n
  console.log(
    `${String(s.episode).padStart(8)}  ${String(s.lines).padStart(6)}  ${String(s.linesSolo).padStart(5)}  ${String(s.pieces).padStart(6)}  ${String(s.decisions).padStart(10)}  ${s.reward.toFixed(2).padStart(10)}  ${msPer.toFixed(1).padStart(11)}`,
  )
}

const half = Math.floor(episodes / 2)
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length)
const h = agent.history
const summary = (xs: typeof h) => `${avg(xs.map((s) => s.lines)).toFixed(2)} líneas (${avg(xs.map((s) => s.linesSolo)).toFixed(2)} solas), ${avg(xs.map((s) => s.pieces)).toFixed(1)} piezas`
console.log(`\nPrimera mitad: ${summary(h.slice(0, half))}`)
console.log(`Segunda mitad: ${summary(h.slice(half))}`)
console.log(`Total: ${decisions} decisiones en ${((performance.now() - t0) / 1000).toFixed(1)} s`)
