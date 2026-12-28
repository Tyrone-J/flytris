// Red leaky integrate-and-fire del conectoma, con los parámetros de Shiu et al. 2024
// (github.com/philshiu/Drosophila_brain_model, model.py):
//   dv/dt = (v0 - v + g) / t_mbr,  dg/dt = -g / tau,  spike: v > v_th → v = v_rst, g = 0
//   cada sinapsis suma w_syn × (nº de sinapsis con signo) a g del postsináptico tras t_dly.
// Añadido para aprender: plasticidad de tres factores (traza × dopamina) en las sinapsis KC→MBON.

export interface BrainData {
  n: number
  nnz: number
  offsets: Int32Array
  targets: Int32Array
  /** Sinapsis con signo (positivo excitatorio, negativo inhibitorio). */
  weights: Float32Array
}

export function parseBrainBin(buf: ArrayBuffer): BrainData {
  const dv = new DataView(buf)
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
  if (magic !== 'FLY1') throw new Error(`brain.bin inválido (magic ${magic})`)
  const n = dv.getUint32(4, true)
  const nnz = dv.getUint32(8, true)
  let off = 12
  const offsets = new Int32Array(buf, off, n + 1); off += (n + 1) * 4
  const targets = new Int32Array(buf, off, nnz); off += nnz * 4
  const weights = new Float32Array(buf, off, nnz)
  return { n, nnz, offsets, targets, weights }
}

export interface LifParams {
  dt: number       // ms
  v0: number       // mV
  vReset: number
  vTh: number
  tauM: number     // ms
  tauSyn: number
  tRef: number
  delay: number
  wSyn: number     // mV por sinapsis
  fPoi: number     // escala de la entrada Poisson (w_syn × f_poi basta para disparar)
  tauTrace: number // ms, trazas pre/post para la elegibilidad
  tauElig: number  // ms, olvido de la elegibilidad
  /** Entrada regular en vez de Poisson: misma tasa → mismo número de spikes por ventana (menos ruido). */
  regularInput: boolean
}

export const SHIU_PARAMS: LifParams = {
  dt: 0.5, v0: -52, vReset: -52, vTh: -45, tauM: 20, tauSyn: 5, tRef: 2.2, delay: 1.8,
  wSyn: 0.275, fPoi: 250, tauTrace: 20, tauElig: 1000, regularInput: true,
}

export class LifNetwork {
  readonly n: number
  readonly p: LifParams
  readonly data: BrainData
  readonly v: Float32Array
  readonly g: Float32Array
  readonly refr: Float32Array
  /** Tasa Poisson externa por neurona (Hz). */
  readonly inputRate: Float32Array
  /** Fase acumulada de la entrada regular por neurona. */
  private readonly inputPhase: Float32Array
  /** Spikes por neurona desde el último resetCounts(). */
  readonly counts: Uint16Array
  /** Pesos efectivos (mV); los plásticos cambian con la dopamina. */
  readonly w: Float32Array

  private readonly ringSize: number
  private readonly ring: Float32Array
  private head = 0
  private spiked: Int32Array
  private rngState = 0x9e3779b9

  // Plasticidad KC→MBON
  private readonly plasticEdges: Int32Array
  private readonly w0: Float32Array
  private readonly elig: Float32Array
  private readonly edgeToPlastic: Int32Array
  /** Aristas plásticas entrantes por neurona MBON (CSR inverso). */
  private readonly inOffsets: Int32Array
  private readonly inPlastic: Int32Array
  private readonly isPre: Uint8Array
  private readonly isPost: Uint8Array
  private readonly traceIdx: Int32Array
  private readonly trace: Float32Array
  private readonly preOfPlastic: Int32Array

  constructor(data: BrainData, plasticPre: number[] = [], plasticPost: number[] = [], params: Partial<LifParams> = {}) {
    this.p = { ...SHIU_PARAMS, ...params }
    this.data = data
    const n = (this.n = data.n)
    this.v = new Float32Array(n).fill(this.p.v0)
    this.g = new Float32Array(n)
    this.refr = new Float32Array(n)
    this.inputRate = new Float32Array(n)
    this.inputPhase = new Float32Array(n)
    this.counts = new Uint16Array(n)
    this.spiked = new Int32Array(n)
    this.w = new Float32Array(data.nnz)
    for (let k = 0; k < data.nnz; k++) this.w[k] = data.weights[k] * this.p.wSyn

    const d = Math.max(1, Math.round(this.p.delay / this.p.dt))
    this.ringSize = d + 1
    this.ring = new Float32Array(this.ringSize * n)

    this.isPre = new Uint8Array(n)
    this.isPost = new Uint8Array(n)
    for (const i of plasticPre) this.isPre[i] = 1
    for (const i of plasticPost) this.isPost[i] = 1
    const edges: number[] = []
    const pres: number[] = []
    this.edgeToPlastic = new Int32Array(data.nnz).fill(-1)
    for (const i of plasticPre) {
      for (let k = data.offsets[i]; k < data.offsets[i + 1]; k++) {
        if (this.isPost[data.targets[k]] && data.weights[k] > 0) {
          this.edgeToPlastic[k] = edges.length
          edges.push(k)
          pres.push(i)
        }
      }
    }
    this.plasticEdges = Int32Array.from(edges)
    this.preOfPlastic = Int32Array.from(pres)
    this.w0 = Float32Array.from(edges, (k) => this.w[k])
    this.elig = new Float32Array(edges.length)
    const inCount = new Int32Array(n + 1)
    for (const k of edges) inCount[data.targets[k] + 1]++
    for (let i = 0; i < n; i++) inCount[i + 1] += inCount[i]
    this.inOffsets = inCount
    this.inPlastic = new Int32Array(edges.length)
    const fill = inCount.slice(0, n)
    for (let p = 0; p < edges.length; p++) this.inPlastic[fill[data.targets[edges[p]]]++] = p
    this.traceIdx = Int32Array.from(new Set([...plasticPre, ...plasticPost]))
    this.trace = new Float32Array(n)
    for (let i = 0; i < n; i++) this.inputPhase[i] = this.rand()
  }

  get plasticCount() { return this.plasticEdges.length }

  seed(s: number) { this.rngState = (s >>> 0) || 1 }

  private rand(): number {
    let x = this.rngState
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5
    this.rngState = x >>> 0
    return this.rngState / 4294967296
  }

  resetCounts() { this.counts.fill(0) }

  /** Vuelve al reposo sin tocar los pesos aprendidos. */
  resetState() {
    this.v.fill(this.p.v0); this.g.fill(0); this.refr.fill(0); this.ring.fill(0); this.trace.fill(0)
    // fases desfasadas al azar para que las neuronas de entrada no disparen todas a la vez
    for (let i = 0; i < this.n; i++) this.inputPhase[i] = this.rand()
  }

  step() {
    const { n, p, v, g, refr, inputRate, counts, ring, trace, isPre, isPost } = this
    const dt = p.dt
    const gDecay = Math.exp(-dt / p.tauSyn)
    const kM = dt / p.tauM
    const poiKick = p.wSyn * p.fPoi
    const regular = p.regularInput
    const phase = this.inputPhase
    const probScale = dt / 1000
    const base = this.head * n
    let nSp = 0

    for (let i = 0; i < n; i++) {
      const incoming = ring[base + i]
      if (incoming !== 0) { g[i] += incoming; ring[base + i] = 0 }
      const rate = inputRate[i]
      if (refr[i] > 0 && rate === 0) { refr[i] -= dt; continue }
      let vi = v[i] + kM * (p.v0 - v[i] + g[i])
      g[i] *= gDecay
      if (rate > 0) {
        if (regular) {
          phase[i] += rate * probScale
          if (phase[i] >= 1) { phase[i] -= 1; vi += poiKick }
        } else if (this.rand() < rate * probScale) vi += poiKick
      }
      if (vi > p.vTh) {
        vi = p.vReset
        g[i] = 0
        // Igual que Shiu: las neuronas con entrada Poisson no tienen periodo refractario.
        refr[i] = rate > 0 ? 0 : p.tRef
        this.spiked[nSp++] = i
        if (counts[i] < 65535) counts[i]++
      }
      v[i] = vi
    }

    const { offsets, targets } = this.data
    const w = this.w
    const writeBase = ((this.head + this.ringSize - 1) % this.ringSize) * n
    const hasPlastic = this.plasticEdges.length > 0
    for (let s = 0; s < nSp; s++) {
      const i = this.spiked[s]
      for (let k = offsets[i]; k < offsets[i + 1]; k++) ring[writeBase + targets[k]] += w[k]
      if (!hasPlastic) continue
      // Elegibilidad: coincidencia pre (KC) / post (MBON) con trazas exponenciales.
      if (isPre[i]) {
        for (let k = offsets[i]; k < offsets[i + 1]; k++) {
          const pl = this.edgeToPlastic[k]
          if (pl >= 0) this.elig[pl] += trace[targets[k]]
        }
      }
      if (isPost[i]) {
        for (let q = this.inOffsets[i]; q < this.inOffsets[i + 1]; q++) {
          const pl = this.inPlastic[q]
          this.elig[pl] += trace[this.preOfPlastic[pl]]
        }
      }
      if (isPre[i] || isPost[i]) trace[i] += 1
    }
    if (hasPlastic) {
      const tDecay = Math.exp(-dt / p.tauTrace)
      const idx = this.traceIdx
      for (let j = 0; j < idx.length; j++) trace[idx[j]] *= tDecay
    }
    this.head = (this.head + 1) % this.ringSize
  }

  run(ms: number) {
    const steps = Math.round(ms / this.p.dt)
    for (let s = 0; s < steps; s++) this.step()
    if (this.plasticEdges.length) {
      const decay = Math.exp(-ms / this.p.tauElig)
      for (let j = 0; j < this.elig.length; j++) this.elig[j] *= decay
    }
  }

  /**
   * Regla de tres factores. En el cuerpo pedunculado la dopamina de las PAM deprime
   * las sinapsis KC→MBON que estuvieron activas (Hige et al. 2015): Δw = -η·DA·e.
   * `recover` devuelve lentamente los pesos a su valor original para que no se apaguen.
   */
  applyDopamine(da: number, eta = 0.02, recover = 0.001) {
    const { plasticEdges, w0, elig, w } = this
    for (let j = 0; j < plasticEdges.length; j++) {
      const k = plasticEdges[j]
      let wk = w[k] - eta * da * elig[j] * w0[j]
      wk += (w0[j] - wk) * recover
      w[k] = Math.min(2 * w0[j], Math.max(0, wk))
    }
  }

  getPlasticWeights(): Float32Array {
    return Float32Array.from(this.plasticEdges, (k) => this.w[k])
  }

  setPlasticWeights(ws: Float32Array) {
    if (ws.length !== this.plasticEdges.length) throw new Error('pesos plásticos de tamaño distinto')
    for (let j = 0; j < ws.length; j++) this.w[this.plasticEdges[j]] = ws[j]
  }

  resetPlasticWeights() {
    for (let j = 0; j < this.plasticEdges.length; j++) {
      this.w[this.plasticEdges[j]] = this.w0[j]
    }
  }

  countGroup(idx: ArrayLike<number>): number {
    let s = 0
    for (let j = 0; j < idx.length; j++) s += this.counts[idx[j]]
    return s
  }
}
