// Motor de sonido estilo TETR.IO / Tetris moderno usando Web Audio API con buffers precargados.

class SoundManager {
  private ctx: AudioContext | null = null
  private buffers: Map<string, AudioBuffer> = new Map()
  private enabled: boolean = true
  private volume: number = 0.6
  private loading: boolean = false

  constructor() {
    // Restaurar preferencia de sonido del usuario si existe
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('flytris_sound')
      if (saved !== null) this.enabled = saved === 'true'
    }
  }

  private initContext() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (AudioCtx) {
        this.ctx = new AudioCtx()
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
  }

  async loadSounds() {
    if (this.loading || typeof window === 'undefined') return
    this.loading = true
    this.initContext()
    if (!this.ctx) return

    const soundNames = ['rotate', 'move', 'lock', 'clear1', 'clear2', 'clear3', 'clear4', 'topout']
    const base = import.meta.env.BASE_URL || '/'

    await Promise.all(
      soundNames.map(async (name) => {
        try {
          const res = await fetch(`${base}sounds/${name}.wav`)
          if (!res.ok) return
          const arrayBuffer = await res.arrayBuffer()
          if (this.ctx) {
            const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer)
            this.buffers.set(name, audioBuffer)
          }
        } catch {
          // Si falla la carga, el sintetizador de reserva se encargará
        }
      }),
    )
  }

  private playBuffer(name: string, gainMultiplier = 1.0) {
    if (!this.enabled) return
    this.initContext()
    if (!this.ctx) return

    const buffer = this.buffers.get(name)
    if (!buffer) {
      this.fallbackSynth(name)
      return
    }

    try {
      const source = this.ctx.createBufferSource()
      source.buffer = buffer
      const gainNode = this.ctx.createGain()
      gainNode.gain.value = Math.max(0, Math.min(1, this.volume * gainMultiplier))
      source.connect(gainNode)
      gainNode.connect(this.ctx.destination)
      source.start(0)
    } catch {
      // Ignorar errores de reproducción si el contexto está bloqueado
    }
  }

  /** Síntesis pura en tiempo real si los archivos .wav aún no terminaron de decodificar */
  private fallbackSynth(type: string) {
    if (!this.enabled) return
    this.initContext()
    if (!this.ctx) return

    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.connect(gain)
    gain.connect(this.ctx.destination)

    switch (type) {
      case 'rotate':
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(650, t)
        osc.frequency.exponentialRampToValueAtTime(1300, t + 0.05)
        gain.gain.setValueAtTime(this.volume * 0.4, t)
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05)
        osc.start(t)
        osc.stop(t + 0.05)
        break
      case 'move':
        osc.type = 'sine'
        osc.frequency.setValueAtTime(900, t)
        gain.gain.setValueAtTime(this.volume * 0.25, t)
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.03)
        osc.start(t)
        osc.stop(t + 0.03)
        break
      case 'lock':
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(160, t)
        osc.frequency.exponentialRampToValueAtTime(45, t + 0.09)
        gain.gain.setValueAtTime(this.volume * 0.6, t)
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1)
        osc.start(t)
        osc.stop(t + 0.1)
        break
      case 'clear1':
      case 'clear2':
      case 'clear3':
      case 'clear4':
        osc.type = 'sine'
        osc.frequency.setValueAtTime(587.33, t) // D5
        osc.frequency.exponentialRampToValueAtTime(1174.66, t + 0.2) // D6
        gain.gain.setValueAtTime(this.volume * 0.5, t)
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22)
        osc.start(t)
        osc.stop(t + 0.22)
        break
      case 'topout':
        osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(260, t)
        osc.frequency.exponentialRampToValueAtTime(60, t + 0.35)
        gain.gain.setValueAtTime(this.volume * 0.45, t)
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.35)
        osc.start(t)
        osc.stop(t + 0.35)
        break
    }
  }

  playRotate() {
    this.playBuffer('rotate', 0.85)
  }

  playMove() {
    this.playBuffer('move', 0.55)
  }

  playLock() {
    this.playBuffer('lock', 1.0)
  }

  playClear(lines: number) {
    if (lines >= 4) {
      this.playBuffer('clear4', 1.2)
    } else if (lines === 3) {
      this.playBuffer('clear3', 1.1)
    } else if (lines === 2) {
      this.playBuffer('clear2', 1.0)
    } else {
      this.playBuffer('clear1', 0.95)
    }
  }

  playTopOut() {
    this.playBuffer('topout', 1.0)
  }

  toggle(): boolean {
    this.enabled = !this.enabled
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('flytris_sound', String(this.enabled))
    }
    if (this.enabled) {
      this.initContext()
      this.playRotate()
    }
    return this.enabled
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol))
  }
}

export const sound = new SoundManager()
