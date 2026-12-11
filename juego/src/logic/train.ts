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
