// Capa de lectura entrenable: actividad de neuronas del cerebro → probabilidad de cada colocación.
// Se entrena con REINFORCE con baseline (la recompensa que también llega al cerebro como azúcar)
// y por imitación cuando el maestro enseña la colocación correcta.

export interface ReadoutParams {
  lr: number
  temperature: number
  baselineRate: number
  imitationLr: number // cuánto copia al maestro en cada lección
}

export const DEFAULT_READOUT: ReadoutParams = { lr: 0.05, temperature: 1, baselineRate: 0.02, imitationLr: 0.1 }

export class Readout {
  readonly nIn: number
  readonly nOut: number
  readonly W: Float32Array
  readonly b: Float32Array
  readonly probs: Float32Array
  p: ReadoutParams
  baseline = 0

  private lastX: Float32Array | null = null
  private lastAction = -1
  private rng: () => number

  constructor(nIn: number, nOut: number, params: Partial<ReadoutParams> = {}, rng: () => number = Math.random) {
    this.nIn = nIn
    this.nOut = nOut
    this.p = { ...DEFAULT_READOUT, ...params }
    this.rng = rng
    this.W = new Float32Array(nOut * nIn)
    for (let k = 0; k < this.W.length; k++) this.W[k] = (rng() - 0.5) * 0.01
    this.b = new Float32Array(nOut)
    this.probs = new Float32Array(nOut)
  }

  /**
   * Calcula la política sobre las salidas válidas (`valid[i] !== 0`), elige una y la recuerda
   * para aprender después. Si el maestro fuerza una salida (`forced`), se elige esa.
   */
  act(x: Float32Array, valid: Uint8Array, forced?: number): number {
    this.lastX = x
    const { nIn, nOut, W, b, probs } = this
    let max = -Infinity
    for (let a = 0; a < nOut; a++) {
      if (!valid[a]) { probs[a] = -Infinity; continue }
      let s = b[a]
      const row = a * nIn
      for (let j = 0; j < nIn; j++) s += W[row + j] * x[j]
      probs[a] = s / this.p.temperature
      if (probs[a] > max) max = probs[a]
    }
    let sum = 0
    for (let a = 0; a < nOut; a++) { probs[a] = valid[a] ? Math.exp(probs[a] - max) : 0; sum += probs[a] }
    for (let a = 0; a < nOut; a++) probs[a] /= sum
    let action = -1
    let u = this.rng()
    for (let a = 0; a < nOut; a++) {
      if (!valid[a]) continue
      action = a
      u -= probs[a]
      if (u < 0) break
    }
    if (forced !== undefined && valid[forced]) action = forced
    this.lastAction = action
    return action
  }

  /** ∇ log π(a|x) escalado por `step`, sobre la última decisión. */
  private push(step: number, target: number) {
    const x = this.lastX
    if (!x || target < 0) return
    const { nIn, nOut, W, b, probs } = this
    for (let o = 0; o < nOut; o++) {
      if (probs[o] === 0 && o !== target) continue
      const g = step * ((o === target ? 1 : 0) - probs[o])
      b[o] += g
      const row = o * nIn
      for (let j = 0; j < nIn; j++) W[row + j] += g * x[j]
    }
  }

  /** Recompensa recibida por la última decisión (REINFORCE con baseline). */
  learn(reward: number) {
    const adv = reward - this.baseline
    this.baseline += this.p.baselineRate * (reward - this.baseline)
    if (adv !== 0) this.push(this.p.lr * adv, this.lastAction)
  }

  /** Lección del maestro: acerca la política a `target` sin esperar recompensa. */
  imitate(target: number) {
    this.push(this.p.imitationLr, target)
  }
}
