// ¿Qué siente la mosca pieza a pieza? Cuenta cuántas piezas dan azúcar, amargo o nada, y comprueba que
// las neuronas de dopamina de recompensa (PAM) y de castigo (PPL1) responden en el sentido correcto.
// Uso: npx vite-node scripts/check-feelings.ts [--pieces 300]

import { readFileSync } from 'node:fs'
import { parseBrainBin } from '../src/brain/lif'
import { FlyAgent } from '../src/agent/agent'
import type { ConnectomeIO } from '../src/agent/io'

const i = process.argv.indexOf('--pieces')
const N = i >= 0 ? Number(process.argv[i + 1]) : 300

const buf = readFileSync('public/connectome/brain.bin')
const data = parseBrainBin(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
const io = JSON.parse(readFileSync('public/connectome/io.json', 'utf8')) as ConnectomeIO
const agent = new FlyAgent(data, io, { seed: 3, controlMode: 'macro', instantPlacement: true, thinkingSteps: 0, dropSteps: 0, hintRate: 0.3 })

let pieces = 0, sugar = 0, bitter = 0, neutral = 0
let linesSugar = 0, lines = 0, overBitter = 0, overs = 0, holesBitter = 0, holes = 0
const after: { feeling: number; pam: number; ppl: number; da: number }[] = []
let pending: number | null = null
while (pieces < N) {
  const d = agent.decide()
  if (pending !== null) {
    // la sensación de la pieza anterior llega al cerebro en ESTA ventana
    after.push({ feeling: pending, pam: d.rates.PAM, ppl: d.rates.PPL1, da: d.dopamine })
    pending = null
  }
  if (!d.locked) continue
  pieces++
  if (d.feeling > 0.1) sugar++
  else if (d.feeling < -0.1) bitter++
  else neutral++
  if (d.cleared > 0) { lines++; if (d.feeling > 0.1) linesSugar++ }
  if (d.gameOver) { overs++; if (d.feeling < -0.1) overBitter++ }
  if (d.reward < -0.25 && d.cleared === 0 && !d.gameOver) { holes++; if (d.feeling < -0.1) holesBitter++ }
  pending = d.feeling
}
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : 'n/a')
console.log(`${pieces} piezas: azúcar ${pct(sugar, pieces)}, nada ${pct(neutral, pieces)}, amargo ${pct(bitter, pieces)}`)
console.log(`líneas con azúcar: ${linesSugar}/${lines} · top-outs con amargo: ${overBitter}/${overs} · piezas con hueco/altura con amargo: ${holesBitter}/${holes}`)
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const pos = after.filter((a) => a.feeling > 0.1), neg = after.filter((a) => a.feeling < -0.1), zero = after.filter((a) => Math.abs(a.feeling) <= 0.1)
console.log(`tras sensación buena  (${pos.length}): PAM ${avg(pos.map((a) => a.pam)).toFixed(1)} Hz, PPL1 ${avg(pos.map((a) => a.ppl)).toFixed(1)} Hz, dopamina ${avg(pos.map((a) => a.da)).toFixed(2)}`)
console.log(`tras sensación mala   (${neg.length}): PAM ${avg(neg.map((a) => a.pam)).toFixed(1)} Hz, PPL1 ${avg(neg.map((a) => a.ppl)).toFixed(1)} Hz, dopamina ${avg(neg.map((a) => a.da)).toFixed(2)}`)
console.log(`tras pieza neutra     (${zero.length}): PAM ${avg(zero.map((a) => a.pam)).toFixed(1)} Hz, PPL1 ${avg(zero.map((a) => a.ppl)).toFixed(1)} Hz, dopamina ${avg(zero.map((a) => a.da)).toFixed(2)}`)
