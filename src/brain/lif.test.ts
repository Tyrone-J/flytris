import { describe, expect, it } from 'vitest'
import { LifNetwork, type BrainData } from './lif'

/** Red sintética: lista de aristas [pre, post, sinapsis con signo]. */
function makeData(n: number, edges: [number, number, number][]): BrainData {
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const offsets = new Int32Array(n + 1)
  for (const [pre] of edges) offsets[pre + 1]++
  for (let i = 0; i < n; i++) offsets[i + 1] += offsets[i]
  return {
    n,
    nnz: edges.length,
    offsets,
    targets: Int32Array.from(edges, (e) => e[1]),
    weights: Float32Array.from(edges, (e) => e[2]),
  }
}

describe('LifNetwork', () => {
  it('sin entrada, la red queda en reposo', () => {
    const net = new LifNetwork(makeData(3, [[0, 1, 10]]))
    net.run(500)
    expect(net.countGroup([0, 1, 2])).toBe(0)
  })

  it('una neurona con entrada Poisson dispara aproximadamente a su tasa', () => {
    const net = new LifNetwork(makeData(1, []))
    net.seed(7)
    net.inputRate[0] = 100
    net.run(2000)
    // Cada evento Poisson suma 68.75 mV → un spike por evento: ~200 spikes en 2 s.
    expect(net.counts[0]).toBeGreaterThan(160)
    expect(net.counts[0]).toBeLessThan(240)
  })

  it('una sinapsis excitatoria fuerte propaga la actividad y una inhibitoria la suprime', () => {
    const exc = new LifNetwork(makeData(2, [[0, 1, 60]]))
    exc.inputRate[0] = 100
    exc.run(1000)
    expect(exc.counts[1]).toBeGreaterThan(20)

    // 2 excita a 1 igual que antes, pero 0 lo inhibe con fuerza.
    const inh = new LifNetwork(makeData(3, [[0, 1, -200], [2, 1, 60]]))
    inh.inputRate[0] = 100
    inh.inputRate[2] = 100
    inh.run(1000)
    const onlyExc = new LifNetwork(makeData(3, [[2, 1, 60]]))
    onlyExc.inputRate[2] = 100
    onlyExc.run(1000)
    expect(inh.counts[1]).toBeLessThan(onlyExc.counts[1] * 0.5)
  })

  it('la dopamina deprime las sinapsis KC→MBON que estuvieron activas', () => {
    // 0 = KC activa, 1 = KC silenciosa, 2 = MBON
    const net = new LifNetwork(makeData(3, [[0, 2, 60], [1, 2, 60]]), [0, 1], [2])
    expect(net.plasticCount).toBe(2)
    net.inputRate[0] = 150
    net.run(1000)
    const before = net.getPlasticWeights()
    net.applyDopamine(1, 0.05, 0)
    const after = net.getPlasticWeights()
    expect(after[0]).toBeLessThan(before[0])
    expect(after[1]).toBeCloseTo(before[1])

    net.resetPlasticWeights()
    const reset = net.getPlasticWeights()
    expect(reset[0]).toBeCloseTo(before[0])
    expect(reset[1]).toBeCloseTo(before[1])
  })
})
