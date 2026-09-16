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

export interface TrajectoryStep {
  x: Float32Array
  action: number
  probs: Float32Array
}

const MAX_TRAJECTORY = 32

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

  // Ring buffer preasignado: 0 asignaciones de memoria en tiempo de ejecución
  private readonly trajX: Float32Array[]
  private readonly trajProbs: Float32Array[]
  private readonly trajActions: Int32Array
  private trajLen = 0
  private trajHead = 0

  constructor(nIn: number, nOut: number, params: Partial<ReadoutParams> = {}, rng: () => number = Math.random) {
    this.nIn = nIn
    this.nOut = nOut
    this.p = { ...DEFAULT_READOUT, ...params }
    this.rng = rng
    this.W = new Float32Array(nOut * nIn)
    for (let k = 0; k < this.W.length; k++) this.W[k] = (rng() - 0.5) * 0.01
    this.b = new Float32Array(nOut)
    this.probs = new Float32Array(nOut)
    this.trajX = Array.from({ length: MAX_TRAJECTORY }, () => new Float32Array(nIn))
    this.trajProbs = Array.from({ length: MAX_TRAJECTORY }, () => new Float32Array(nOut))
    this.trajActions = new Int32Array(MAX_TRAJECTORY)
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

    // Almacenamiento en ring buffer sin crear objetos nuevos en el heap
    const slot = (this.trajHead + this.trajLen) % MAX_TRAJECTORY
    this.trajX[slot].set(x)
    this.trajProbs[slot].set(probs)
    this.trajActions[slot] = action
    if (this.trajLen < MAX_TRAJECTORY) {
      this.trajLen++
    } else {
      this.trajHead = (this.trajHead + 1) % MAX_TRAJECTORY
    }

    return action
  }

  /** ∇ log π(a|x) escalado por `step`, sobre una decisión específica. */
  private push(step: number, target: number, x: Float32Array, probs: Float32Array) {
    if (!x || target < 0) return
    const { nIn, nOut, W, b } = this
    for (let o = 0; o < nOut; o++) {
      if (probs[o] === 0 && o !== target) continue
      const g = step * ((o === target ? 1 : 0) - probs[o])
      b[o] = Math.max(-5, Math.min(5, b[o] + g))
      const row = o * nIn
      // Sin decaimiento de pesos: en modo teclas hay ~30 actualizaciones por pieza y un 0,9999 por
      // actualización hacía olvidar la mitad de lo aprendido cada ~200 piezas.
      for (let j = 0; j < nIn; j++) W[row + j] += g * x[j]
    }
  }

  /** Recompensa recibida (REINFORCE con descuento gamma sobre la trayectoria de decisiones). */
  learn(reward: number, gamma: number = 0.95) {
    const adv = reward - this.baseline
    // Acotar el baseline [-2.0, 2.0] evita que derrotas consecutivas inviertan el signo relativo del refuerzo
    this.baseline = Math.max(-2.0, Math.min(2.0, this.baseline + this.p.baselineRate * (reward - this.baseline)))
    if (adv !== 0) {
      if (this.trajLen > 0) {
        let g = adv
        for (let k = this.trajLen - 1; k >= 0; k--) {
          const slot = (this.trajHead + k) % MAX_TRAJECTORY
          this.push(this.p.lr * g, this.trajActions[slot], this.trajX[slot], this.trajProbs[slot])
          g *= gamma
        }
      } else if (this.lastX) {
        this.push(this.p.lr * adv, this.lastAction, this.lastX, this.probs)
      }
    }
    this.trajLen = 0
    this.trajHead = 0
  }

  /** Limpia la trayectoria acumulada sin actualizar pesos (por ejemplo, en reinicio). */
  clearTrajectory() {
    this.trajLen = 0
    this.trajHead = 0
  }

  /** Reinicia los pesos y el baseline a valores vírgenes aleatorios. */
  reset() {
    for (let k = 0; k < this.W.length; k++) this.W[k] = (this.rng() - 0.5) * 0.01
    this.b.fill(0)
    this.baseline = 0
    this.lastX = null
    this.lastAction = -1
    this.clearTrajectory()
  }

  /** Lección del maestro: acerca la política a `target` sin esperar recompensa. `scale` atenúa la lección. */
  imitate(target: number, scale = 1) {
    if (this.lastX && scale > 0) {
      this.push(this.p.imitationLr * scale, target, this.lastX, this.probs)
    }
  }
}
