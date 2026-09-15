// Comprueba que el cerebro recortado responde: velocidad, si la vista del tablero llega a las
// neuronas descendentes (DN) y si el azúcar activa las neuronas de dopamina (PAM).
// Uso: npx vite-node scripts/diagnose.ts

import { readFileSync } from 'node:fs'
import { parseBrainBin } from '../src/brain/lif'
import { FlyAgent } from '../src/agent/agent'
import { VisualEncoder } from '../src/agent/encoder'
import type { ConnectomeIO } from '../src/agent/io'
import { TetrisEngine, mulberry32 } from '../src/tetris/engine'

const buf = readFileSync('public/connectome/brain.bin')
const data = parseBrainBin(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
const io = JSON.parse(readFileSync('public/connectome/io.json', 'utf8')) as ConnectomeIO
const agent = new FlyAgent(data, io, { seed: 1 })
const net = agent.net
const G = io.groups

const t0 = performance.now()
for (let i = 0; i < 20; i++) agent.decide()
console.log(`ms por decisión (${agent.opts.windowMs} ms simulados): ${((performance.now() - t0) / 20).toFixed(1)}`)

const visual = new Set<number>()
for (const g of Object.values(io.retinas)) for (const row of g) for (const cell of row) for (const i of cell) visual.add(i)
const enc = new VisualEncoder(io)

function probe(label: string, setup: () => void, ms = 500) {
  net.resetState()
  net.inputRate.fill(0)
  net.seed(3)
  setup()
  net.resetCounts()
  net.run(ms)
  const active = (idx: Iterable<number>) => [...idx].filter((i) => net.counts[i] > 0).length
  const total = net.counts.reduce((a, b) => a + b, 0)
  console.log(
    `${label.padEnd(15)} total=${String(total).padStart(7)}  visual=${net.countGroup([...visual])}  ` +
      `KC=${net.countGroup(G.KC)}(${active(G.KC)})  MBON=${net.countGroup(G.MBON)}(${active(G.MBON)})  ` +
      `PAM=${net.countGroup(G.PAM)}(${active(G.PAM)})  DN=${net.countGroup(G.DN)}(${active(G.DN)})`,
  )
  return Float32Array.from(G.DN, (i) => net.counts[i])
}

const board = (fill: (r: number, c: number) => boolean) => {
  const e = new TetrisEngine({ rng: mulberry32(1) })
  for (let r = 20; r < 40; r++) for (let c = 0; c < 10; c++) if (fill(r, c)) e.board[r][c] = 1
  return e.getObservation()
}

console.log('\nSpikes en 500 ms (entre paréntesis, neuronas que dispararon):')
probe('silencio', () => {})
const empty = probe('tablero vacío', () => enc.encode(board(() => false), net.inputRate))
const low = probe('abajo lleno', () => enc.encode(board((r, c) => r >= 30 && (r + c) % 3 !== 0), net.inputRate))
const left = probe('mitad izq.', () => enc.encode(board((_, c) => c < 5), net.inputRate))
probe('azúcar 150 Hz', () => { for (const i of G.sugar) net.inputRate[i] = 150 })
probe('amargo 150 Hz', () => { for (const i of G.bitter) net.inputRate[i] = 150 })

const l1 = (x: Float32Array, y: Float32Array) => x.reduce((s, v, i) => s + Math.abs(v - y[i]), 0)
console.log(`\nDiferencia en DN (L1): vacío↔abajo=${l1(empty, low)}  vacío↔izq.=${l1(empty, left)}  abajo↔izq.=${l1(low, left)}`)
