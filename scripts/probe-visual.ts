// ¿En qué tipo celular del sistema visual hay que "proyectar" el tablero para que la señal
// llegue a las neuronas descendentes? Estimula cada candidato en el cerebro completo con
// dos patrones (mitad izquierda / mitad derecha de su mapa retinotópico) y mide las DN.
// Uso: python scripts/build_connectome.py --probe && npx vite-node scripts/probe-visual.ts [tipos...]

import { readFileSync } from 'node:fs'
import { LifNetwork, parseBrainBin } from '../src/brain/lif'

interface Meta { cellType: string[]; superClass: string[]; side: string[]; x: number[]; y: number[]; z: number[] }

const buf = readFileSync('data/probe/brain.bin')
const data = parseBrainBin(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
const meta = JSON.parse(readFileSync('data/probe/meta.json', 'utf8')) as Meta
const net = new LifNetwork(data)

const DN: number[] = []
const KC: number[] = [], MBON: number[] = []
meta.superClass.forEach((s, i) => { if (s === 'descending') DN.push(i) })
meta.cellType.forEach((t, i) => { if (t.startsWith('KC')) KC.push(i); if (t.startsWith('MBON')) MBON.push(i) })

const DEFAULT = ['R1-6', 'R7', 'R8', 'L1', 'L2', 'L3', 'L4', 'L5', 'Mi1', 'Mi4', 'Mi9', 'Tm1', 'Tm2', 'Tm3', 'Tm4', 'Tm9', 'Tm20',
  'T2', 'T3', 'T4a', 'T5a', 'LC4', 'LC6', 'LC9', 'LC10a', 'LC11', 'LC12', 'LC15', 'LC16', 'LC17', 'LC18', 'LC22', 'LC26', 'LPLC1', 'LPLC2', 'LPLC4', 'LLPC1']
const types = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT
const RATE = 80, MS = 300

/** Divide las neuronas de un tipo (ojo derecho) en dos mitades por su eje principal de posición. */
function halves(type: string): [number[], number[]] | null {
  const ids = meta.cellType.flatMap((t, i) => (t === type && meta.side[i] === 'right' ? [i] : []))
  if (ids.length < 4) return null
  const pts = ids.map((i) => [meta.x[i], meta.y[i], meta.z[i]])
  const mean = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length)
  // Eje de mayor varianza con iteración de potencia.
  let v = [1, 1, 1]
  for (let it = 0; it < 30; it++) {
    const nv = [0, 0, 0]
    for (const p of pts) {
      const d = [p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]]
      const dot = d[0] * v[0] + d[1] * v[1] + d[2] * v[2]
      for (let k = 0; k < 3; k++) nv[k] += dot * d[k]
    }
    const norm = Math.hypot(...nv) || 1
    v = nv.map((x) => x / norm)
  }
  const proj = ids.map((i, j) => [i, (pts[j][0] - mean[0]) * v[0] + (pts[j][1] - mean[1]) * v[1] + (pts[j][2] - mean[2]) * v[2]])
  proj.sort((a, b) => a[1] - b[1])
  const h = Math.floor(proj.length / 2)
  return [proj.slice(0, h).map((p) => p[0]), proj.slice(h).map((p) => p[0])]
}

function run(stim: number[]) {
  net.resetState(); net.inputRate.fill(0); net.seed(11)
  for (const i of stim) net.inputRate[i] = RATE
  net.resetCounts(); net.run(MS)
  return {
    dn: Float32Array.from(DN, (i) => net.counts[i]),
    total: net.counts.reduce((a, b) => a + b, 0) - stim.reduce((a, i) => a + net.counts[i], 0),
    kc: net.countGroup(KC), mbon: net.countGroup(MBON),
  }
}

console.log(`Cerebro completo: ${data.n} neuronas. Estímulo ${RATE} Hz, ${MS} ms, ojo derecho.\n`)
console.log('tipo     n    spikes_resto  DN_spikes  DN_activas  KC     MBON  dif_DN(A vs B)')
for (const t of types) {
  const hs = halves(t)
  if (!hs) { console.log(`${t.padEnd(7)} (sin neuronas suficientes)`); continue }
  const a = run(hs[0]), b = run(hs[1])
  const dnSpikes = a.dn.reduce((s, x) => s + x, 0) + b.dn.reduce((s, x) => s + x, 0)
  const active = a.dn.reduce((s, x, i) => s + (x > 0 || b.dn[i] > 0 ? 1 : 0), 0)
  const diff = a.dn.reduce((s, x, i) => s + Math.abs(x - b.dn[i]), 0)
  console.log(
    `${t.padEnd(7)} ${String(hs[0].length + hs[1].length).padStart(4)}  ${String(a.total + b.total).padStart(12)}  ${String(dnSpikes).padStart(9)}  ${String(active).padStart(10)}  ${String(a.kc + b.kc).padStart(5)}  ${String(a.mbon + b.mbon).padStart(4)}  ${String(diff).padStart(6)}`,
  )
}
