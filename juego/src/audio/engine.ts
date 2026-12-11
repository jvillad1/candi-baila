import type { MusicClock } from '../logic/clock'
import type { SaveV1 } from '../logic/save'
import { RHYTHMS, eventsAt, type HitEvent, type Rhythm } from '../music/patterns'
import { routeHit } from './routing'
import type { Samples } from './samples'

type Layers = SaveV1['layers']
const SPEED_MULT = [0.8, 1, 1.2] as const // Lento, Normal, Rápido (same as the demo)
const LOOKAHEAD = 0.12
const TICK_MS = 25
const LATE = 0.03
const DRY_INSTS = new Set<HitEvent['inst']>(['tambora', 'bajo'])

const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

/** Diatonic third below m (two scale degrees down), as in the demo. */
function third(m: number, scale: number[]): number {
  let n = m
  let c = 0
  while (c < 2) {
    n--
    if (scale.includes(((n % 12) + 12) % 12)) c++
  }
  return n
}

export class AudioEngine {
  onStep?: (n: number, t: number) => void

  private rhythmIdx = 1
  private layers: Layers = { drum: true, shk: true, bass: true, lead: true }
  private speedIdx: 0 | 1 | 2 = 1
  private playing = false
  private nextStep = 0
  private timer: ReturnType<typeof setInterval> | null = null

  private wet: GainNode // goes through the reverb send
  private dry: GainNode // tambora + bass stay dry
  private noise: AudioBuffer

  constructor(private ctx: AudioContext, private samples: Samples, private clock: MusicClock) {
    const sr = ctx.sampleRate
    const comp = ctx.createDynamicsCompressor()
    const out = ctx.createGain()
    out.gain.value = 0.9
    comp.connect(out)
    out.connect(ctx.destination)
    this.wet = ctx.createGain()
    this.dry = ctx.createGain()
    this.wet.connect(comp)
    this.dry.connect(comp)
    // Generated impulse response: decaying noise, 1.3 s.
    const len = Math.floor(sr * 1.3)
    const ir = ctx.createBuffer(2, len, sr)
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch)
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8)
    }
    const conv = ctx.createConvolver()
    const send = ctx.createGain()
    conv.buffer = ir
    send.gain.value = 0.2
    this.wet.connect(send)
    send.connect(conv)
    conv.connect(comp)
    this.noise = ctx.createBuffer(1, sr, sr)
    const nd = this.noise.getChannelData(0)
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1
    this.syncClock()
  }

  private get rhythm(): Rhythm {
    return RHYTHMS[this.rhythmIdx]
  }

  private syncClock(): void {
    this.clock.retime(this.ctx.currentTime, this.rhythm.bpm, SPEED_MULT[this.speedIdx])
  }

  setRhythm(i: number): void {
    if (!RHYTHMS[i]) return
    this.rhythmIdx = i
    this.syncClock()
  }

  setLayers(l: Layers): void {
    this.layers = { ...l }
  }

  /** s is the speed index 0|1|2 (Lento, Normal, Rápido), as saved. */
  setSpeed(s: 0 | 1 | 2): void {
    this.speedIdx = s
    this.syncClock()
  }

  start(fromStep: number): void {
    void this.ctx.resume()
    this.clock.start(this.ctx.currentTime + 0.08, fromStep)
    this.nextStep = fromStep
    this.playing = true
    if (!this.timer) this.timer = setInterval(() => this.schedule(), TICK_MS)
  }

  stop(): void {
    this.playing = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Route a sample through the same buses (for claps/stomps from onStep). */
  hit(inst: string, key: string | number, t: number, vel: number, dur?: number): void {
    this.samples.play(inst, key, t, vel, DRY_INSTS.has(inst as HitEvent['inst']) ? this.dry : this.wet, dur)
  }

  fx(kind: 'add' | 'del' | 'full' | 'tap' | 'fanfare'): void {
    const t = this.ctx.currentTime + 0.01
    if (kind === 'add') {
      this.hit('marimba', 72, t, 0.7)
      this.hit('marimba', 79, t + 0.09, 0.7)
    } else if (kind === 'del') {
      this.hit('marimba', 67, t, 0.7)
      this.hit('marimba', 60, t + 0.09, 0.7)
    } else if (kind === 'full') {
      this.osc(t, 'triangle', 196, 0.1, 0.3)
      this.osc(t + 0.12, 'triangle', 196, 0.1, 0.3)
    } else if (kind === 'tap') {
      this.hit('marimba', 84, t, 0.45)
    } else {
      const f = t + 0.04
      ;[60, 64, 67, 72, 76, 79].forEach((m, i) => this.hit('marimba', m, f + i * 0.1, 0.9))
      ;[60, 64, 67].forEach((m) => this.accordion(f + 0.6, m, 1.1, 0.035, 0))
      this.hit('tambora', 'x', f + 0.6, 0.9)
      for (let i = 0; i < 60; i++) {
        this.noiseHit(f + 0.3 + Math.random() * 2.8, 0.07, 0.1 + Math.random() * 0.16, 'bandpass', 1000 + Math.random() * 1500, 1.2)
      }
    }
  }

  // ---- scheduler ----

  private schedule(): void {
    if (!this.playing) return
    const now = this.ctx.currentTime
    for (let i = 0; i < 64; i++) {
      const t = this.clock.stepTime(this.nextStep)
      if (t > now + LOOKAHEAD) break
      if (t > now - LATE) this.playStep(this.nextStep, Math.max(t, now))
      this.nextStep++
    }
  }

  private playStep(n: number, t0: number): void {
    const r = this.rhythm
    const stepDur = this.clock.stepDur()
    const t = t0 + Math.random() * 0.005
    if (n < 0) {
      // Count-in: a click every quarter note.
      if (((n % 4) + 4) % 4 === 0) this.hit('claves', 'x', t, 1.7)
    } else {
      for (const e of eventsAt(r, n, this.layers)) {
        const vel = e.vel * (0.86 + Math.random() * 0.28)
        if (e.inst === 'lead') this.playLead(r, t, e.midi, stepDur, vel)
        else routeHit(e, t, vel, (inst, key, tt, v, d) => this.hit(inst, key, tt, v, d), stepDur)
      }
    }
    this.onStep?.(n, t0)
  }

  private playLead(r: Rhythm, t: number, m: number, stepDur: number, vel: number): void {
    switch (r.lead) {
      case 'acordeon':
        this.accordion(t, m, stepDur * 2.4, 0.05 * vel, 6)
        this.accordion(t, third(m, r.scale), stepDur * 2.4, 0.032 * vel, 6)
        break
      case 'flauta':
        this.hit('flauta', m, t, vel, stepDur * 2.8)
        break
      case 'marimba':
        this.hit('marimba', m, t, vel, stepDur * 2.8)
        break
      case 'cajita':
        if (this.samples.has('glock')) this.hit('glock', m, t, vel)
        else this.cajita(t, m)
        break
    }
  }

  // ---- synthesis (no samples for these) ----

  private osc(t: number, type: OscillatorType, f: number, dur: number, vol: number, att = 0.004): void {
    const o = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(f, t)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(vol, t + att)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g)
    g.connect(this.wet)
    o.start(t)
    o.stop(t + dur + 0.03)
  }

  private noiseHit(t: number, dur: number, vol: number, type: BiquadFilterType, freq: number, q: number): void {
    const s = this.ctx.createBufferSource()
    const fl = this.ctx.createBiquadFilter()
    const g = this.ctx.createGain()
    s.buffer = this.noise
    s.loop = true
    fl.type = type
    fl.frequency.value = freq
    fl.Q.value = q
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(vol, t + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.002 + dur)
    s.connect(fl)
    fl.connect(g)
    g.connect(this.wet)
    s.start(t, Math.random() * 0.6, dur + 0.07)
  }

  /** Reed-like voice: detuned saws + square octave, formant filter, tremolo, 40 ms attack. */
  private accordion(t: number, m: number, dur: number, vol: number, cents: number): void {
    const ctx = this.ctx
    const f = hz(m)
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, t)
    env.gain.linearRampToValueAtTime(vol, t + 0.04)
    env.gain.setValueAtTime(vol, t + dur * 0.78)
    env.gain.linearRampToValueAtTime(0.0001, t + dur)
    const trem = ctx.createGain() // tremolo 5.5 Hz
    trem.gain.value = 0.85
    const lfo = ctx.createOscillator()
    const lfoG = ctx.createGain()
    lfo.frequency.value = 5.5
    lfoG.gain.value = 0.15
    lfo.connect(lfoG)
    lfoG.connect(trem.gain)
    const formant = ctx.createBiquadFilter()
    formant.type = 'peaking'
    formant.frequency.value = 1200
    formant.Q.value = 3
    formant.gain.value = 6
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 2400
    lp.connect(formant)
    formant.connect(trem)
    trem.connect(env)
    env.connect(this.wet)
    const voices: [number, OscillatorType, number][] = cents
      ? [[f, 'sawtooth', 1], [f * Math.pow(2, cents / 1200), 'sawtooth', 1], [f * Math.pow(2, -cents / 1200), 'sawtooth', 1], [f * 2, 'square', 0.28]]
      : [[f * 1.004, 'sawtooth', 1], [f * 0.996, 'sawtooth', 1], [f * 2, 'square', 0.28]]
    const nodes: OscillatorNode[] = [lfo]
    for (const [freq, type, gain] of voices) {
      const o = ctx.createOscillator()
      const og = ctx.createGain()
      o.type = type
      o.frequency.value = freq
      og.gain.value = gain * (cents ? 0.7 : 1)
      o.connect(og)
      og.connect(lp)
      nodes.push(o)
    }
    for (const o of nodes) {
      o.start(t)
      o.stop(t + dur + 0.03)
    }
  }

  /** Music-box fallback when there is no glockenspiel sample. */
  private cajita(t: number, m: number): void {
    const f = hz(m) * 2
    this.osc(t, 'sine', f, 0.8, 0.2)
    this.osc(t, 'sine', f * 2.76, 0.2, 0.045)
  }
}
