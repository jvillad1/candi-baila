import type { SaveV1 } from '../logic/save'

export type LeadKind = 'acordeon' | 'flauta' | 'marimba' | 'cajita'
export type Midi = number | null

export type Rhythm = {
  name: string
  color: string
  bpm: number
  lead: LeadKind
  /** Pitch classes of the scale (used for the accordion third). */
  scale: number[]
  /** 16-step patterns; '.' = rest. */
  kick: string
  conga: string
  stick: string
  shk: string
  bass: Midi[] // 16 steps
  mel: Midi[] // 32 steps
}

export type HitEvent =
  | { inst: 'tambora' | 'conga' | 'claves' | 'shaker' | 'guiro'; art: string; vel: number }
  | { inst: 'bajo' | 'lead'; midi: number; vel: number }

const _ = null

// Copied verbatim from prototipo/candi-baila-demo.html
export const RHYTHMS: Rhythm[] = [
  {
    name: 'Puya', color: '#ff8a3d', bpm: 126, lead: 'acordeon', scale: [9, 11, 0, 2, 4, 5, 7],
    kick: 'x..x..x.x..x..x.', conga: 'o.hso.hho.hso.oo', stick: '..x...x...x...x.', shk: 'G.xxG.xxG.xxG.xx',
    bass: [45, _, _, _, 52, _, _, _, 45, _, _, _, 52, _, 50, _],
    mel: [76, _, 76, 79, 76, _, 74, _, 72, _, 74, 76, _, _, 74, _, 72, _, 72, 74, 72, _, 69, _, 67, _, 69, 72, 69, _, _, _],
  },
  {
    name: 'Cumbia', color: '#ffd23f', bpm: 96, lead: 'flauta', scale: [2, 4, 5, 7, 9, 10, 0],
    kick: 'x.......x.......', conga: '..h.o..h..h.o.ll', stick: '......x.......x.', shk: 'X.xxX.xxX.xxX.xx',
    bass: [50, _, _, _, _, _, 57, _, 50, _, _, _, 57, _, 55, _],
    mel: [74, _, _, 77, _, _, 81, _, 79, _, 77, _, 76, _, 74, _, 77, _, _, 81, _, _, 84, _, 81, _, 79, _, 81, _, _, _],
  },
  {
    name: 'Fiesta', color: '#ff8fd0', bpm: 116, lead: 'marimba', scale: [0, 2, 4, 5, 7, 9, 11],
    kick: 'x...x...x...x...', conga: 'h.h.s.h.h.h.o.o.', stick: 'x..x..x...x.x...', shk: 'x.X.x.X.x.X.x.X.',
    bass: [48, _, 60, _, 48, _, 60, _, 53, _, 65, _, 55, _, 67, _],
    mel: [76, _, 76, _, 79, _, 76, _, 72, _, 74, 76, _, _, _, _, 74, _, 74, _, 77, _, 74, _, 71, _, 72, 74, _, _, 79, _],
  },
  {
    name: 'Suave', color: '#58b0ff', bpm: 80, lead: 'cajita', scale: [5, 7, 9, 10, 0, 2, 4],
    kick: 'x.........x.....', conga: '....h.......o.l.', stick: '................', shk: 'X...x...X...x.x.',
    bass: [53, _, _, _, _, _, _, _, 60, _, _, _, 58, _, _, _],
    mel: [81, _, _, _, 84, _, _, _, 81, _, 79, _, 77, _, _, _, 79, _, _, _, 81, _, _, _, 79, _, 77, _, 72, _, _, _],
  },
]

/** Pure: which hits fall on step n (no randomness; humanization is the engine's job). */
export function eventsAt(r: Rhythm, n: number, layers: SaveV1['layers']): HitEvent[] {
  if (n < 0) return []
  const s = n % 16
  const out: HitEvent[] = []
  if (layers.drum) {
    if (r.kick[s] === 'x') out.push({ inst: 'tambora', art: 'x', vel: 0.95 })
    const c = r.conga[s]
    if (c !== '.') out.push({ inst: 'conga', art: c, vel: 1 })
    if (r.stick[s] === 'x') out.push({ inst: 'claves', art: 'x', vel: 1 })
  }
  if (layers.shk) {
    const c = r.shk[s]
    if (c === 'G') out.push({ inst: 'guiro', art: 'x', vel: 1 })
    else if (c !== '.') out.push({ inst: 'shaker', art: c, vel: c === 'X' ? 1 : 0.5 })
  }
  const b = r.bass[s]
  if (layers.bass && b != null) out.push({ inst: 'bajo', midi: b, vel: 1 })
  const m = r.mel[n % 32]
  if (layers.lead && m != null) out.push({ inst: 'lead', midi: m, vel: 1 })
  return out
}
