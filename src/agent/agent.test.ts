import { describe, expect, it } from 'vitest'
import { FlyAgent } from './agent'
import type { ConnectomeIO, Grid } from './io'

const N = 1310
const grid = (from: number): Grid =>
  Array.from({ length: 20 }, (_, r) => Array.from({ length: 10 }, (_, c) => [from + r * 10 + c]))

/** Cerebro mínimo sin conexiones: basta para probar qué se guarda y qué se carga. */
function makeAgent() {
  const io: ConnectomeIO = {
    n: N, nnz: 0, source: 'test', grid: [20, 10], rootIds: [], cellTypes: [],
    groups: { sugar: [1200], bitter: [1201], PAM: [1202], PPL1: [1203], KC: [1204], MBON: [1205], DN: [1206], VPN: [1207], DNa01: [], DNa02: [], DNp01: [], MDN: [] },
    retinas: { board_left: grid(0), board_right: grid(200), piece_left: grid(400), piece_right: grid(600), ghost_left: grid(800), ghost_right: grid(1000) },
  }
  return new FlyAgent({ n: N, nnz: 0, offsets: new Int32Array(N + 1), targets: new Int32Array(0), weights: new Float32Array(0) }, io)
}

describe('guardar y cargar la mosca', () => {
  it('el autoguardado en modo teclas no borra lo aprendido en modo colocación', () => {
    const trained = makeAgent()
    trained.opts.controlMode = 'macro'
    trained.macroReadout.b2.fill(0.75)
    trained.macroReadout.baseline = 0.5

    // Recarga: la app arranca en modo teclas, carga lo guardado y vuelve a autoguardar.
    const reloaded = makeAgent()
    expect(reloaded.opts.controlMode).toBe('micro')
    expect(reloaded.importWeights(trained.exportWeights(true))).toBe(true)
    reloaded.microReadout.b2.fill(0.25)

    const again = makeAgent()
    expect(again.importWeights(reloaded.exportWeights(true))).toBe(true)
    expect(again.macroReadout.b2[0]).toBe(0.75)
    expect(again.macroReadout.baseline).toBe(0.5)
    expect(again.microReadout.b2[0]).toBe(0.25)
  })

  it('una mosca con nombre solo trae su modo y no toca el otro', () => {
    const named = makeAgent()
    named.opts.controlMode = 'macro'
    named.macroReadout.b2.fill(0.75)
    const saved = named.exportWeights()
    expect(saved.other).toBeUndefined()

    const current = makeAgent()
    current.microReadout.b2.fill(0.25)
    expect(current.importWeights(saved)).toBe(true)
    expect(current.macroReadout.b2[0]).toBe(0.75)
    expect(current.microReadout.b2[0]).toBe(0.25)
  })
})
