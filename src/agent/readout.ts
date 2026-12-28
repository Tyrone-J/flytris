// Capa de lectura entrenable: actividad del cerebro → probabilidad de cada salida (tecla o colocación).
//
// Dos ramas que se suman en los logits:
//   - Rama global (dispersa): las ≈50k neuronas → capa oculta ReLU de 128. Solo ~1-2k disparan por ventana,
//     así que el cálculo recorre solo las entradas no nulas.
//   - Rama convolucional (opcional): un mapa retinotópico C×20×10 (retina: tablero, pieza, sombra; y las
//     neuronas del lóbulo óptico con campo receptivo conocido) → conv 3×3 ×16 → conv 3×3 ×32 (paso 2).
//     Aprende "forma de la pieza + hueco" una sola vez para todas las posiciones, en lugar de columna por
//     columna como hacía la rama global.
//
// Se entrena de tres formas con la misma regla de gradiente: refuerzo (REINFORCE sobre la trayectoria de
// teclas de cada pieza), imitación en vivo (maestro) e imitación offline en lote con Adam (scripts/imitate.ts).

export interface ReadoutParams {
  lr: number
  temperature: number
  baselineRate: number
  imitationLr: number // cuánto copia al maestro en cada lección
  hidden: number
}

export const DEFAULT_READOUT: ReadoutParams = { lr: 0.002, temperature: 1, baselineRate: 0.02, imitationLr: 0.01, hidden: 128 }

const MAX_TRAJECTORY = 32
const K = 3 // tamaño del filtro
export const CONV_F1 = 16
export const CONV_F2 = 32

export interface MapShape { C: number; H: number; W: number }

export interface ReadoutWeights {
  nIn: number
  hidden: number
  nOut: number
  W1: Float32Array // [nIn][hidden]
  b1: Float32Array
  W2: Float32Array // [nOut][hidden]
  b2: Float32Array
  /** Rama convolucional (ausente en pesos antiguos: se inicializa a cero y la mosca juega igual que antes). */
  conv?: { C: number; H: number; W: number; F1: number; F2: number; K1: Float32Array; c1: Float32Array; K2: Float32Array; c2: Float32Array; W3: Float32Array }
}

export class Readout {
  readonly nIn: number
  readonly hidden: number
  readonly nOut: number
  readonly W1: Float32Array
  readonly b1: Float32Array
  readonly W2: Float32Array
  readonly b2: Float32Array
  readonly probs: Float32Array
  p: ReadoutParams
  baseline = 0

  // rama convolucional
  readonly map: MapShape | null
  readonly H2: number
  readonly W2c: number
  readonly K1: Float32Array // [F1][C][K][K]
  readonly c1: Float32Array // [F1]
  readonly K2: Float32Array // [F2][F1][K][K]
  readonly c2: Float32Array // [F2]
  readonly W3: Float32Array // [nOut][F2*H2*W2c]
  private readonly a1: Float32Array
  private readonly a2: Float32Array
  private readonly da1: Float32Array
  private readonly da2: Float32Array
  private readonly lastMap: Float32Array

  private readonly h: Float32Array
  private readonly dh: Float32Array
  private readonly dLogits: Float32Array
  private nzIdx: Int32Array
  private nzVal: Float32Array
  private nnz = 0
  private readonly lastValid: Uint8Array
  private rng: () => number

  private readonly trajIdx: Int32Array[] = []
  private readonly trajVal: Float32Array[] = []
  private readonly trajMap: Float32Array[] = []
  private readonly trajNnz: Int32Array
  private readonly trajActions: Int32Array
  private readonly trajValid: Uint8Array[] = []
  private trajLen = 0
  private trajHead = 0

  private adam: Map<Float32Array, { m: Float32Array; v: Float32Array }> | null = null
  private adamT = 0

  constructor(nIn: number, nOut: number, params: Partial<ReadoutParams> = {}, rng: () => number = Math.random, map: MapShape | null = null) {
    this.nIn = nIn
    this.nOut = nOut
    this.p = { ...DEFAULT_READOUT, ...params }
    this.hidden = this.p.hidden
    this.rng = rng
    const H = this.hidden
    this.W1 = new Float32Array(nIn * H)
    this.b1 = new Float32Array(H)
    this.W2 = new Float32Array(nOut * H)
    this.b2 = new Float32Array(nOut)
    this.probs = new Float32Array(nOut)
    this.h = new Float32Array(H)
    this.dh = new Float32Array(H)
    this.dLogits = new Float32Array(nOut)
    this.nzIdx = new Int32Array(nIn)
    this.nzVal = new Float32Array(nIn)
    this.lastValid = new Uint8Array(nOut).fill(1)
    this.trajNnz = new Int32Array(MAX_TRAJECTORY)
    this.trajActions = new Int32Array(MAX_TRAJECTORY)

    this.map = map
    const mapLen = map ? map.C * map.H * map.W : 0
    this.H2 = map ? Math.ceil(map.H / 2) : 0
    this.W2c = map ? Math.ceil(map.W / 2) : 0
    const V = CONV_F2 * this.H2 * this.W2c
    this.K1 = new Float32Array(map ? CONV_F1 * map.C * K * K : 0)
    this.c1 = new Float32Array(map ? CONV_F1 : 0)
    this.K2 = new Float32Array(map ? CONV_F2 * CONV_F1 * K * K : 0)
    this.c2 = new Float32Array(map ? CONV_F2 : 0)
    this.W3 = new Float32Array(map ? nOut * V : 0)
    this.a1 = new Float32Array(map ? CONV_F1 * map.H * map.W : 0)
    this.a2 = new Float32Array(V)
    this.da1 = new Float32Array(this.a1.length)
    this.da2 = new Float32Array(V)
    this.lastMap = new Float32Array(mapLen)

    for (let k = 0; k < MAX_TRAJECTORY; k++) {
      this.trajIdx.push(new Int32Array(4096))
      this.trajVal.push(new Float32Array(4096))
      this.trajMap.push(new Float32Array(mapLen))
      this.trajValid.push(new Uint8Array(nOut))
    }
    this.reset()
  }

  get convSize() { return this.W3.length / this.nOut }

  /** Pesos iniciales: la entrada global está normalizada (‖x‖=1), así que W1 ~ N(0,1) da h ~ N(0,1). */
  reset() {
    const gauss = () => {
      const u = Math.max(1e-9, this.rng()), v = this.rng()
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
    }
    for (let k = 0; k < this.W1.length; k++) this.W1[k] = gauss()
    this.b1.fill(0)
    const s2 = Math.sqrt(2 / this.hidden)
    for (let k = 0; k < this.W2.length; k++) this.W2[k] = gauss() * s2 * 0.5
    this.b2.fill(0)
    if (this.map) {
      const s1 = Math.sqrt(2 / (this.map.C * K * K))
      for (let k = 0; k < this.K1.length; k++) this.K1[k] = gauss() * s1
      const sk2 = Math.sqrt(2 / (CONV_F1 * K * K))
      for (let k = 0; k < this.K2.length; k++) this.K2[k] = gauss() * sk2
      const s3 = Math.sqrt(2 / this.convSize)
      for (let k = 0; k < this.W3.length; k++) this.W3[k] = gauss() * s3 * 0.5
      this.c1.fill(0); this.c2.fill(0)
    }
    this.baseline = 0
    this.clearTrajectory()
    this.adam = null
  }

  // ── convolución ─────────────────────────────────────────────────────────────

  private convForward(map: Float32Array) {
    const { map: ms, a1, a2, K1, c1, K2, c2, H2, W2c } = this
    if (!ms) return
    const { C, H, W } = ms
    // conv1: paso 1, relleno 1
    for (let f = 0; f < CONV_F1; f++) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let s = c1[f]
        for (let c = 0; c < C; c++) for (let ky = 0; ky < K; ky++) {
          const yy = y + ky - 1
          if (yy < 0 || yy >= H) continue
          for (let kx = 0; kx < K; kx++) {
            const xx = x + kx - 1
            if (xx < 0 || xx >= W) continue
            s += K1[((f * C + c) * K + ky) * K + kx] * map[(c * H + yy) * W + xx]
          }
        }
        a1[(f * H + y) * W + x] = s > 0 ? s : 0
      }
    }
    // conv2: paso 2, relleno 1
    for (let f = 0; f < CONV_F2; f++) {
      for (let oy = 0; oy < H2; oy++) for (let ox = 0; ox < W2c; ox++) {
        let s = c2[f]
        for (let c = 0; c < CONV_F1; c++) for (let ky = 0; ky < K; ky++) {
          const yy = 2 * oy + ky - 1
          if (yy < 0 || yy >= H) continue
          for (let kx = 0; kx < K; kx++) {
            const xx = 2 * ox + kx - 1
            if (xx < 0 || xx >= W) continue
            s += K2[((f * CONV_F1 + c) * K + ky) * K + kx] * a1[(c * H + yy) * W + xx]
          }
        }
        a2[(f * H2 + oy) * W2c + ox] = s > 0 ? s : 0
      }
    }
  }

  /** Gradiente de la rama conv dado dA2 (ya con la máscara ReLU aplicada); acumula en los pesos con `upd`. */
  private convBackward(map: Float32Array, upd: (w: Float32Array, i: number, g: number) => void) {
    const { map: ms, a1, K1, K2, da1, da2, H2, W2c } = this
    if (!ms) return
    const { C, H, W } = ms
    da1.fill(0)
    for (let f = 0; f < CONV_F2; f++) {
      for (let oy = 0; oy < H2; oy++) for (let ox = 0; ox < W2c; ox++) {
        const g = da2[(f * H2 + oy) * W2c + ox]
        if (g === 0) continue
        upd(this.c2, f, g)
        for (let c = 0; c < CONV_F1; c++) for (let ky = 0; ky < K; ky++) {
          const yy = 2 * oy + ky - 1
          if (yy < 0 || yy >= H) continue
          for (let kx = 0; kx < K; kx++) {
            const xx = 2 * ox + kx - 1
            if (xx < 0 || xx >= W) continue
            const ai = (c * H + yy) * W + xx
            const wi = ((f * CONV_F1 + c) * K + ky) * K + kx
            da1[ai] += K2[wi] * g
            upd(K2, wi, g * a1[ai])
          }
        }
      }
    }
    for (let i = 0; i < a1.length; i++) if (a1[i] <= 0) da1[i] = 0
    for (let f = 0; f < CONV_F1; f++) {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const g = da1[(f * H + y) * W + x]
        if (g === 0) continue
        upd(this.c1, f, g)
        for (let c = 0; c < C; c++) for (let ky = 0; ky < K; ky++) {
          const yy = y + ky - 1
          if (yy < 0 || yy >= H) continue
          for (let kx = 0; kx < K; kx++) {
            const xx = x + kx - 1
            if (xx < 0 || xx >= W) continue
            upd(K1, ((f * C + c) * K + ky) * K + kx, g * map[(c * H + yy) * W + xx])
          }
        }
      }
    }
  }

  // ── pasada hacia delante ────────────────────────────────────────────────────

  private forwardSparse(idx: Int32Array, val: Float32Array, nnz: number, valid: Uint8Array | null, map: Float32Array | null) {
    const { hidden: H, nOut, W1, b1, W2, b2, h, probs, W3, a2 } = this
    h.set(b1)
    for (let q = 0; q < nnz; q++) {
      const row = idx[q] * H, x = val[q]
      for (let k = 0; k < H; k++) h[k] += W1[row + k] * x
    }
    for (let k = 0; k < H; k++) if (h[k] < 0) h[k] = 0
    const V = this.convSize
    if (this.map && map) this.convForward(map)
    let max = -Infinity
    for (let a = 0; a < nOut; a++) {
      if (valid && !valid[a]) { probs[a] = -Infinity; continue }
      let s = b2[a]
      const row = a * H
      for (let k = 0; k < H; k++) s += W2[row + k] * h[k]
      if (this.map && map) {
        const r3 = a * V
        for (let k = 0; k < V; k++) s += W3[r3 + k] * a2[k]
      }
      probs[a] = s / this.p.temperature
      if (probs[a] > max) max = probs[a]
    }
    let sum = 0
    for (let a = 0; a < nOut; a++) { probs[a] = probs[a] === -Infinity ? 0 : Math.exp(probs[a] - max); sum += probs[a] }
    for (let a = 0; a < nOut; a++) probs[a] /= sum
  }

  private sparsify(x: Float32Array) {
    let n = 0
    for (let j = 0; j < x.length; j++) if (x[j] !== 0) { this.nzIdx[n] = j; this.nzVal[n] = x[j]; n++ }
    this.nnz = n
  }

  /**
   * Calcula la política sobre las salidas válidas, elige una y la recuerda para aprender después.
   * `map` es el mapa retinotópico (si la lectura tiene rama conv). Si el maestro fuerza una salida, se elige esa.
   */
  act(x: Float32Array, valid: Uint8Array, forced?: number, map: Float32Array | null = null): number {
    this.sparsify(x)
    this.lastValid.set(valid)
    if (map && this.lastMap.length === map.length) this.lastMap.set(map)
    this.forwardSparse(this.nzIdx, this.nzVal, this.nnz, valid, this.map ? this.lastMap : null)
    const { nOut, probs } = this
    let action = -1
    let u = this.rng()
    for (let a = 0; a < nOut; a++) {
      if (!valid[a]) continue
      action = a
      u -= probs[a]
      if (u < 0) break
    }
    if (forced !== undefined && valid[forced]) action = forced

    const slot = (this.trajHead + this.trajLen) % MAX_TRAJECTORY
    const n = Math.min(this.nnz, this.trajIdx[slot].length)
    this.trajIdx[slot].set(this.nzIdx.subarray(0, n))
    this.trajVal[slot].set(this.nzVal.subarray(0, n))
    this.trajNnz[slot] = n
    this.trajActions[slot] = action
    this.trajValid[slot].set(valid)
    if (this.map) this.trajMap[slot].set(this.lastMap)
    if (this.trajLen < MAX_TRAJECTORY) this.trajLen++
    else this.trajHead = (this.trajHead + 1) % MAX_TRAJECTORY
    return action
  }

  // ── pasada hacia atrás ──────────────────────────────────────────────────────

  private step(idx: Int32Array, val: Float32Array, nnz: number, valid: Uint8Array | null, target: number, lr: number, soft: Float32Array | null = null, map: Float32Array | null = null) {
    if ((target < 0 && !soft) || lr === 0) return
    this.forwardSparse(idx, val, nnz, valid, map)
    const { hidden: H, nOut, W1, b1, W2, b2, h, dh, dLogits, probs, W3, a2, da2 } = this
    for (let a = 0; a < nOut; a++) dLogits[a] = (soft ? soft[a] : a === target ? 1 : 0) - probs[a]
    dh.fill(0)
    for (let a = 0; a < nOut; a++) {
      const g = dLogits[a]
      if (g === 0) continue
      const row = a * H
      for (let k = 0; k < H; k++) dh[k] += W2[row + k] * g
    }
    for (let k = 0; k < H; k++) if (h[k] <= 0) dh[k] = 0

    const ad = this.adam
    let upd: (w: Float32Array, i: number, g: number) => void
    if (!ad) {
      upd = (w, i, g) => { w[i] += lr * g }
    } else {
      this.adamT++
      const b1c = 1 - Math.pow(0.9, this.adamT), b2c = 1 - Math.pow(0.999, this.adamT)
      upd = (w, i, g) => {
        const st = ad.get(w)!
        st.m[i] = 0.9 * st.m[i] + 0.1 * g
        st.v[i] = 0.999 * st.v[i] + 0.001 * g * g
        w[i] += lr * (st.m[i] / b1c) / (Math.sqrt(st.v[i] / b2c) + 1e-8)
      }
    }
    const V = this.convSize
    for (let a = 0; a < nOut; a++) {
      const g = dLogits[a]
      if (g === 0) continue
      upd(b2, a, g)
      const row = a * H
      for (let k = 0; k < H; k++) upd(W2, row + k, g * h[k])
    }
    for (let k = 0; k < H; k++) upd(b1, k, dh[k])
    for (let q = 0; q < nnz; q++) {
      const row = idx[q] * H, x = val[q]
      for (let k = 0; k < H; k++) upd(W1, row + k, dh[k] * x)
    }
    if (this.map && map) {
      da2.fill(0)
      for (let a = 0; a < nOut; a++) {
        const g = dLogits[a]
        if (g === 0) continue
        const r3 = a * V
        for (let k = 0; k < V; k++) { da2[k] += W3[r3 + k] * g; upd(W3, r3 + k, g * a2[k]) }
      }
      for (let k = 0; k < V; k++) if (a2[k] <= 0) da2[k] = 0
      this.convBackward(map, upd)
    }
  }

  /** Recompensa recibida (REINFORCE con descuento gamma sobre la trayectoria de decisiones). */
  learn(reward: number, gamma = 0.95) {
    const adv = Math.max(-1, Math.min(1, reward - this.baseline))
    this.baseline = Math.max(-2, Math.min(2, this.baseline + this.p.baselineRate * (reward - this.baseline)))
    if (adv !== 0) {
      let g = adv
      for (let k = this.trajLen - 1; k >= 0; k--) {
        const slot = (this.trajHead + k) % MAX_TRAJECTORY
        this.step(this.trajIdx[slot], this.trajVal[slot], this.trajNnz[slot], this.trajValid[slot], this.trajActions[slot], this.p.lr * g, null, this.map ? this.trajMap[slot] : null)
        g *= gamma
      }
    }
    this.clearTrajectory()
  }

  clearTrajectory() {
    this.trajLen = 0
    this.trajHead = 0
  }

  /** Lección del maestro sobre la última entrada: acerca la política a `target`. `scale` atenúa la lección. */
  imitate(target: number, scale = 1) {
    if (this.nnz > 0 && scale > 0) this.step(this.nzIdx, this.nzVal, this.nnz, this.lastValid, target, this.p.imitationLr * scale, null, this.map ? this.lastMap : null)
  }

  // ── entrenamiento offline ───────────────────────────────────────────────────

  enableAdam() {
    if (this.adam) return
    this.adam = new Map()
    for (const w of [this.W1, this.b1, this.W2, this.b2, this.K1, this.c1, this.K2, this.c2, this.W3]) {
      this.adam.set(w, { m: new Float32Array(w.length), v: new Float32Array(w.length) })
    }
    this.adamT = 0
  }
  disableAdam() { this.adam = null }

  trainSample(idx: Int32Array, val: Float32Array, nnz: number, valid: Uint8Array | null, target: number, lr: number, soft: Float32Array | null = null, map: Float32Array | null = null): boolean {
    this.forwardSparse(idx, val, nnz, valid, map)
    const ok = this.argmax() === target
    this.step(idx, val, nnz, valid, target, lr, soft, map)
    return ok
  }

  predict(idx: Int32Array, val: Float32Array, nnz: number, valid: Uint8Array | null, map: Float32Array | null = null): number {
    this.forwardSparse(idx, val, nnz, valid, map)
    return this.argmax()
  }

  private argmax(): number {
    let best = -1, bp = -1
    for (let a = 0; a < this.nOut; a++) if (this.probs[a] > bp) { bp = this.probs[a]; best = a }
    return best
  }

  // ── serialización ──────────────────────────────────────────────────────────

  getWeights(): ReadoutWeights {
    const w: ReadoutWeights = { nIn: this.nIn, hidden: this.hidden, nOut: this.nOut, W1: Float32Array.from(this.W1), b1: Float32Array.from(this.b1), W2: Float32Array.from(this.W2), b2: Float32Array.from(this.b2) }
    if (this.map) w.conv = { ...this.map, F1: CONV_F1, F2: CONV_F2, K1: Float32Array.from(this.K1), c1: Float32Array.from(this.c1), K2: Float32Array.from(this.K2), c2: Float32Array.from(this.c2), W3: Float32Array.from(this.W3) }
    return w
  }

  /** Devuelve false si las formas no coinciden. Pesos sin rama conv se cargan con la rama conv a cero. */
  setWeights(w: ReadoutWeights): boolean {
    if (w.nIn !== this.nIn || w.hidden !== this.hidden || w.nOut !== this.nOut) return false
    if (w.conv && this.map) {
      const c = w.conv
      if (c.C !== this.map.C || c.H !== this.map.H || c.W !== this.map.W || c.F1 !== CONV_F1 || c.F2 !== CONV_F2) return false
    }
    this.W1.set(w.W1); this.b1.set(w.b1); this.W2.set(w.W2); this.b2.set(w.b2)
    if (this.map) {
      if (w.conv) { this.K1.set(w.conv.K1); this.c1.set(w.conv.c1); this.K2.set(w.conv.K2); this.c2.set(w.conv.c2); this.W3.set(w.conv.W3) }
      else this.W3.fill(0) // pesos antiguos: la rama conv no aporta hasta que se entrene
    }
    return true
  }
}

const MAGIC = 'FLYW'

/** Formato binario: 'FLYW' u32 ver | u32 nIn hidden nOut | (ver 2: u32 C H W F1 F2) | arrays f32. */
export function serializeReadout(w: ReadoutWeights): ArrayBuffer {
  const ver = w.conv ? 2 : 1
  const head = ver === 2 ? 40 : 20
  const arrays = [w.W1, w.b1, w.W2, w.b2, ...(w.conv ? [w.conv.K1, w.conv.c1, w.conv.K2, w.conv.c2, w.conv.W3] : [])]
  const total = head + 4 * arrays.reduce((s, a) => s + a.length, 0)
  const buf = new ArrayBuffer(total)
  const dv = new DataView(buf)
  for (let i = 0; i < 4; i++) dv.setUint8(i, MAGIC.charCodeAt(i))
  dv.setUint32(4, ver, true); dv.setUint32(8, w.nIn, true); dv.setUint32(12, w.hidden, true); dv.setUint32(16, w.nOut, true)
  if (w.conv) { dv.setUint32(20, w.conv.C, true); dv.setUint32(24, w.conv.H, true); dv.setUint32(28, w.conv.W, true); dv.setUint32(32, w.conv.F1, true); dv.setUint32(36, w.conv.F2, true) }
  let off = head
  for (const arr of arrays) { new Float32Array(buf, off, arr.length).set(arr); off += arr.length * 4 }
  return buf
}

export function deserializeReadout(buf: ArrayBuffer): ReadoutWeights {
  const dv = new DataView(buf)
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3))
  if (magic !== MAGIC) throw new Error(`invalid weights file (magic ${magic})`)
  const ver = dv.getUint32(4, true)
  const nIn = dv.getUint32(8, true), hidden = dv.getUint32(12, true), nOut = dv.getUint32(16, true)
  let off = ver === 2 ? 40 : 20
  const take = (n: number) => { const a = new Float32Array(buf.slice(off, off + n * 4)); off += n * 4; return a }
  const w: ReadoutWeights = { nIn, hidden, nOut, W1: take(nIn * hidden), b1: take(hidden), W2: take(nOut * hidden), b2: take(nOut) }
  if (ver === 2) {
    const C = dv.getUint32(20, true), H = dv.getUint32(24, true), W = dv.getUint32(28, true), F1 = dv.getUint32(32, true), F2 = dv.getUint32(36, true)
    const V = F2 * Math.ceil(H / 2) * Math.ceil(W / 2)
    w.conv = { C, H, W, F1, F2, K1: take(F1 * C * K * K), c1: take(F1), K2: take(F2 * F1 * K * K), c2: take(F2), W3: take(nOut * V) }
  }
  return w
}
