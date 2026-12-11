import { describe, expect, it } from 'vitest'
import { RHYTHMS, eventsAt } from '../music/patterns'
import { routeHit } from './routing'

const ALL = { drum: true, shk: true, bass: true, lead: true }

describe('routeHit', () => {
  it('plays tambora, conga, guiro and bajo samples on Puya step 0', () => {
    const calls: [string, string | number, number, number][] = []
    for (const e of eventsAt(RHYTHMS[0], 0, ALL)) routeHit(e, 1.5, 1, (i, k, t, v) => calls.push([i, k, t, v]))
    const insts = calls.map((c) => c[0])
    expect(insts).toEqual(expect.arrayContaining(['tambora', 'conga', 'guiro', 'bajo']))
    expect(insts).not.toContain('lead')
    expect(calls.find((c) => c[0] === 'tambora')?.[1]).toBe('x')
    expect(calls.find((c) => c[0] === 'bajo')?.[1]).toBe(45)
    expect(calls.every((c) => c[2] === 1.5)).toBe(true)
  })
})
