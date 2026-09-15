// Capa de lectura entrenable: spikes de neuronas descendentes y MBONs → probabilidad de cada botón.
// Se entrena con REINFORCE con baseline y trazas de elegibilidad, usando la misma recompensa
// que llega al cerebro como azúcar y dopamina.

import { ACTIONS } from '../tetris/engine'

export interface ReadoutParams {
  lr: number
  lambda: number     // decaimiento de la traza de elegibilidad por decisión
  temperature: number
  baselineRate: number
  imitationLr: number // cuánto copia al maestro en cada pista
}

export const DEFAULT_READOUT: ReadoutParams = { lr: 0.01, lambda: 0.9, temperature: 1, baselineRate: 0.01, imitationLr: 0.03 }

export class Readout {
  readonly nIn: number
  readonly nOut = ACTIONS.length
  readonly W: Float32Array
  readonly b: Float32Array
  readonly probs: Float32Array
  p: ReadoutParams
  baseline = 0

  private readonly zW: Float32Array
  private readonly zb: Float32Array
  private rng: () => number

  constructor(nIn: number, params: Partial<ReadoutParams> = {}, rng: () => number = Math.random) {
    this.nIn = nIn
    this.p = { ...DEFAULT_READOUT, ...params }
    this.rng = rng
    this.W = new Float32Array(this.nOut * nIn)
    for (let k = 0; k < this.W.length; k++) this.W[k] = (rng() - 0.5) * 0.02
    this.b = new Float32Array(this.nOut)
    this.probs = new Float32Array(this.nOut)
    this.zW = new Float32Array(this.W.length)
    this.zb = new Float32Array(this.nOut)
  }

  private lastX: Float32Array | null = null

  /**
   * Calcula la política, elige una acción y acumula su gradiente en la traza.
   * Si el maestro fuerza una acción (`forced`), la traza se calcula para esa acción.
   */
  act(x: Float32Array, forced?: number): number {
    this.lastX = x
    const { nIn, nOut, W, b, probs } = this
    let max = -Infinity
    for (let a = 0; a < nOut; a++) {
      let s = b[a]
      const row = a * nIn
      for (let j = 0; j < nIn; j++) s += W[row + j] * x[j]
      probs[a] = s / this.p.temperature
      if (probs[a] > max) max = probs[a]
    }
    let sum = 0
    for (let a = 0; a < nOut; a++) { probs[a] = Math.exp(probs[a] - max); sum += probs[a] }
    for (let a = 0; a < nOut; a++) probs[a] /= sum
    let u = this.rng(), action = nOut - 1
    for (let a = 0; a < nOut - 1; a++) {
      u -= probs[a]
      if (u < 0) { action = a; break }
    }
    if (forced !== undefined) action = forced
    // ∇ log π(a|x) = (1[a] - π) ⊗ x
    const { zW, zb } = this
    const lam = this.p.lambda
    for (let k = 0; k < zW.length; k++) zW[k] *= lam
    for (let o = 0; o < nOut; o++) {
      const gradLogit = (o === action ? 1 : 0) - probs[o]
      zb[o] = zb[o] * lam + gradLogit
      const row = o * nIn
      for (let j = 0; j < nIn; j++) zW[row + j] += gradLogit * x[j]
    }
    return action
  }

  /** Aplica la recompensa recibida tras la última acción. */
  learn(reward: number) {
    const adv = reward - this.baseline
    this.baseline += this.p.baselineRate * (reward - this.baseline)
    if (adv === 0) return
    const step = this.p.lr * adv
    const { W, b, zW, zb } = this
    for (let k = 0; k < W.length; k++) W[k] += step * zW[k]
    for (let o = 0; o < b.length; o++) b[o] += step * zb[o]
  }

  /** Pista del maestro: acerca la política a la acción `target` (entropía cruzada) sin esperar recompensa. */
  imitate(target: number) {
    const x = this.lastX
    if (!x) return
    const { nIn, nOut, W, b, probs } = this
    const lr = this.p.imitationLr
    for (let o = 0; o < nOut; o++) {
      const g = lr * ((o === target ? 1 : 0) - probs[o])
      b[o] += g
      const row = o * nIn
      for (let j = 0; j < nIn; j++) W[row + j] += g * x[j]
    }
  }

  resetTrace() {
    this.zW.fill(0)
    this.zb.fill(0)
  }
}
