export type StepId = number
export type Train = (StepId | null)[]

export const TRAIN_LEN = 8

export function addStep(t: Train, id: StepId): { train: Train; added: boolean } {
  const i = t.indexOf(null)
  if (i < 0) return { train: t.slice(), added: false }
  const train = t.slice()
  train[i] = id
  return { train, added: true }
}

export function removeAt(t: Train, i: number): Train {
  const train = t.slice()
  if (i >= 0 && i < train.length) train[i] = null
  return train
}

/** 4 if the last filled car has index < 4 (or none), else 8. */
export function loopBars(t: Train): 4 | 8 {
  let last = -1
  t.forEach((s, i) => { if (s !== null) last = i })
  return last < 4 ? 4 : 8
}

export function stepForBar(t: Train, bar: number, loop: 4 | 8): StepId | null {
  if (bar < 0) return null
  return t[bar % loop] ?? null
}

/** Bars a dance lasts before the party. */
export const DANCE_BARS = 32

export type DanceMoment =
  | { kind: 'count'; beat: number } // count-in, beat 0..3
  | { kind: 'step'; bar: number; wagon: number; step: StepId | null }
  | { kind: 'end' }

/** What the dance shows at `pos` (sixteenths; the count-in is -16..0). */
export function danceAt(pos: number, t: Train, loop: 4 | 8): DanceMoment {
  if (pos < 0) return { kind: 'count', beat: Math.max(0, Math.floor((pos + 16) / 4)) }
  const bar = Math.floor(pos / 16)
  if (bar >= DANCE_BARS) return { kind: 'end' }
  const wagon = bar % loop
  return { kind: 'step', bar, wagon, step: t[wagon] ?? null }
}
