/** Manifest: paths are relative to the manifest URL. */
export type Manifest = Record<string, { arts?: Record<string, string[]>; notes?: Record<string, string> }>

type Bank = { arts: Map<string, AudioBuffer[]>; notes: { midi: number; buf: AudioBuffer }[] }

/** Max wait for the whole sample bank; slow wifi continues with what loaded. */
export const LOAD_TIMEOUT_MS = 20000

/** Decoded sample bank. Missing instruments/samples are silent no-ops. */
export class Samples {
  private banks = new Map<string, Bank>()
  private rr = new Map<string, number>() // round-robin counters per inst/art
  private ctx: BaseAudioContext | null = null

  async load(manifestUrl: string, ctx: BaseAudioContext, onProgress?: (done: number, total: number) => void): Promise<void> {
    this.ctx = ctx
    const base = new URL(manifestUrl, globalThis.location?.href)
    let manifest: Manifest
    try {
      manifest = (await (await fetch(base)).json()) as Manifest
    } catch (e) {
      console.warn('sound manifest failed; playing without samples', e)
      return
    }
    const jobs: { inst: string; art?: string; midi?: number; path: string }[] = []
    for (const [inst, def] of Object.entries(manifest)) {
      for (const [art, paths] of Object.entries(def.arts ?? {})) for (const path of paths) jobs.push({ inst, art, path })
      for (const [midi, path] of Object.entries(def.notes ?? {})) jobs.push({ inst, midi: Number(midi), path })
    }
    let done = 0
    onProgress?.(0, jobs.length)
    const all = Promise.all(
      jobs.map(async (j) => {
        try {
          const res = await fetch(new URL(j.path, base))
          const buf = await ctx.decodeAudioData(await res.arrayBuffer())
          const bank = this.bank(j.inst)
          if (j.art !== undefined) {
            const list = bank.arts.get(j.art) ?? []
            list.push(buf)
            bank.arts.set(j.art, list)
          } else if (j.midi !== undefined) {
            bank.notes.push({ midi: j.midi, buf })
          }
        } catch {
          // A missing file (slow wifi) just leaves that sample silent.
        }
        onProgress?.(++done, jobs.length)
      }),
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((res) => {
      timer = setTimeout(() => {
        console.warn('sample loading timed out; continuing with what loaded')
        res()
      }, LOAD_TIMEOUT_MS)
    })
    await Promise.race([all.then(() => undefined), timeout])
    clearTimeout(timer)
    for (const b of this.banks.values()) b.notes.sort((a, c) => a.midi - c.midi)
  }

  has(inst: string): boolean {
    return this.banks.has(inst)
  }

  /** Play an articulation (string) or the nearest note (midi). Never throws. */
  play(inst: string, key: string | number, t: number, vel: number, dest?: AudioNode, dur?: number): void {
    const ctx = this.ctx
    const bank = this.banks.get(inst)
    if (!ctx || !bank) return
    try {
      let buf: AudioBuffer | undefined
      let rate = 1
      if (typeof key === 'number') {
        let best: { midi: number; buf: AudioBuffer } | undefined
        for (const n of bank.notes) if (!best || Math.abs(n.midi - key) < Math.abs(best.midi - key)) best = n
        if (!best) return
        buf = best.buf
        rate = Math.pow(2, (key - best.midi) / 12)
      } else {
        const list = bank.arts.get(key)
        if (!list || !list.length) return
        const id = inst + '/' + key
        const i = this.rr.get(id) ?? 0
        this.rr.set(id, i + 1)
        buf = list[i % list.length]
      }
      const src = ctx.createBufferSource()
      const g = ctx.createGain()
      src.buffer = buf
      src.playbackRate.value = rate
      g.gain.value = vel
      src.connect(g)
      g.connect(dest ?? ctx.destination)
      src.start(t)
      if (dur !== undefined && dur > 0) {
        // Note-off: short release so pitched samples do not ring their full length.
        const REL = 0.06
        g.gain.setValueAtTime(vel, t + dur)
        g.gain.linearRampToValueAtTime(0, t + dur + REL)
        src.stop(t + dur + REL)
      }
    } catch {
      // Ignore: a failed hit must not break the music loop.
    }
  }

  private bank(inst: string): Bank {
    let b = this.banks.get(inst)
    if (!b) {
      b = { arts: new Map(), notes: [] }
      this.banks.set(inst, b)
    }
    return b
  }
}
