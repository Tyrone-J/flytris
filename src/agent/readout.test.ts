import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../tetris/engine'
import { Readout, deserializeReadout, serializeReadout } from './readout'

/** Problema sintético: 4 clases, cada una activa un grupo distinto de entradas dispersas (con ruido). */
function makeData(n: number, nIn: number, rng: () => number) {
  const out: { idx: Int32Array; val: Float32Array; y: number }[] = []
  for (let i = 0; i < n; i++) {
    const y = Math.floor(rng() * 4)
    const idx: number[] = [], val: number[] = []
    for (let k = 0; k < 30; k++) { idx.push((y * 100 + Math.floor(rng() * 100)) % nIn); val.push(0.5 + rng()) }
    for (let k = 0; k < 20; k++) { idx.push(Math.floor(rng() * nIn)); val.push(rng()) }
    const norm = Math.sqrt(val.reduce((s, v) => s + v * v, 0))
    out.push({ idx: Int32Array.from(idx), val: Float32Array.from(val.map((v) => v / norm)), y })
  }
  return out
}

describe('Readout', () => {
  it('aprende un problema separable con Adam (offline) y generaliza', () => {
    const rng = mulberry32(3)
    const nIn = 2000
    const data = makeData(600, nIn, rng)
    const r = new Readout(nIn, 4, { hidden: 32 }, mulberry32(9))
    r.enableAdam()
    let acc = 0
    for (let e = 0; e < 5; e++) {
      let ok = 0
      for (const s of data.slice(100)) if (r.trainSample(s.idx, s.val, s.idx.length, null, s.y, 0.002)) ok++
      acc = ok / 500
    }
    let okTest = 0
    for (const s of data.slice(0, 100)) if (r.predict(s.idx, s.val, s.idx.length, null) === s.y) okTest++
    expect(acc).toBeGreaterThan(0.9)
    expect(okTest / 100).toBeGreaterThan(0.85)
  })

  it('la rama convolucional reconoce una forma en cualquier posición del mapa', () => {
    // Mapa 1×8×8; clase 0 = barra horizontal de 3, clase 1 = barra vertical de 3, en posición aleatoria.
    const rng = mulberry32(21)
    const shape = { C: 1, H: 8, W: 8 }
    const nIn = 10
    const mk = () => {
      const y = Math.floor(rng() * 2)
      const map = new Float32Array(64)
      const r0 = Math.floor(rng() * (y === 0 ? 8 : 6)), c0 = Math.floor(rng() * (y === 0 ? 6 : 8))
      for (let k = 0; k < 3; k++) map[y === 0 ? r0 * 8 + c0 + k : (r0 + k) * 8 + c0] = 1
      return { map, y }
    }
    const data = Array.from({ length: 600 }, mk)
    // la entrada global es un vector constante: toda la información está en el mapa
    const idx = Int32Array.from([0]), val = Float32Array.from([1])
    const r = new Readout(nIn, 2, { hidden: 8 }, mulberry32(4), shape)
    r.enableAdam()
    for (let e = 0; e < 6; e++) for (const s of data.slice(100)) r.trainSample(idx, val, 1, null, s.y, 0.003, null, s.map)
    let ok = 0
    for (const s of data.slice(0, 100)) if (r.predict(idx, val, 1, null, s.map) === s.y) ok++
    expect(ok / 100).toBeGreaterThan(0.9)
  }, 30_000) // entrena 3000 muestras: ~5 s, justo el límite por defecto de Vitest

  it('la imitación en vivo (SGD) sube la probabilidad de la tecla enseñada', () => {
    const rng = mulberry32(5)
    const nIn = 500
    const x = new Float32Array(nIn)
    for (let k = 0; k < 40; k++) x[Math.floor(rng() * nIn)] = 0.15
    const valid = new Uint8Array(7).fill(1)
    const r = new Readout(nIn, 7, { hidden: 16, imitationLr: 0.05 }, mulberry32(1))
    r.act(x, valid)
    const before = r.probs[3]
    for (let i = 0; i < 30; i++) { r.act(x, valid); r.imitate(3) }
    r.act(x, valid)
    expect(r.probs[3]).toBeGreaterThan(before)
    expect(r.probs[3]).toBeGreaterThan(0.6)
  })

  it('serializa y deserializa los pesos (con y sin rama conv) y acepta pesos antiguos sin conv', () => {
    const r = new Readout(50, 7, { hidden: 8 }, mulberry32(2), { C: 2, H: 4, W: 4 })
    const w = r.getWeights()
    expect(w.conv).toBeDefined()
    const back = deserializeReadout(serializeReadout(w))
    expect(back.conv?.W3.length).toBe(w.conv?.W3.length)
    expect(Array.from(back.conv!.K1.slice(0, 5))).toEqual(Array.from(w.conv!.K1.slice(0, 5)))
    const r2 = new Readout(50, 7, { hidden: 8 }, mulberry32(3), { C: 2, H: 4, W: 4 })
    expect(r2.setWeights(back)).toBe(true)
    // pesos antiguos (sin conv) cargan con la rama conv apagada
    const old = deserializeReadout(serializeReadout({ ...w, conv: undefined }))
    expect(old.conv).toBeUndefined()
    expect(r2.setWeights(old)).toBe(true)
    expect(Array.from(r2.W3).every((v) => v === 0)).toBe(true)
    expect(new Readout(50, 7, { hidden: 16 }).setWeights(back)).toBe(false)
  })
})
