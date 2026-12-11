import { describe, expect, it } from 'vitest'
import { RHYTHMS, eventsAt, type HitEvent } from './patterns'

const art = (e?: HitEvent) => (e && 'art' in e ? e.art : undefined)
const midi = (e?: HitEvent) => (e && 'midi' in e ? e.midi : undefined)

const ALL = { drum: true, shk: true, bass: true, lead: true }
const NONE = { drum: false, shk: false, bass: false, lead: false }

describe('patterns', () => {
  it('has the 4 demo rhythms with well-formed data', () => {
    expect(RHYTHMS.map((r) => r.name)).toEqual(['Puya', 'Cumbia', 'Fiesta', 'Suave'])
    expect(RHYTHMS.map((r) => r.bpm)).toEqual([126, 96, 116, 80])
    for (const r of RHYTHMS) {
      for (const s of [r.kick, r.conga, r.stick, r.shk]) expect(s).toHaveLength(16)
      expect(r.bass).toHaveLength(16)
      expect(r.mel).toHaveLength(32)
    }
  })

  it('maps step 0 of Puya to all instruments', () => {
    const puya = RHYTHMS[0]
    expect(eventsAt(puya, 0, ALL).map((e) => e.inst)).toEqual(
      expect.arrayContaining(['tambora', 'conga', 'guiro', 'bajo', 'lead']),
    )
  })

  it('is silent with every layer off', () => {
    expect(eventsAt(RHYTHMS[0], 0, NONE)).toEqual([])
  })

  it('reads the 32-step melody and wraps the 16-step patterns', () => {
    expect(midi(eventsAt(RHYTHMS[1], 16 + 3, ALL).find((e) => e.inst === 'lead'))).toBe(RHYTHMS[1].mel[19])
    expect(eventsAt(RHYTHMS[1], 32, ALL)).toEqual(eventsAt(RHYTHMS[1], 0, ALL))
  })

  it('maps characters to instruments and articulations', () => {
    const cumbia = RHYTHMS[1] // shk 'X' at 0, conga '.' at 0, kick x at 0
    const e0 = eventsAt(cumbia, 0, ALL)
    expect(art(e0.find((e) => e.inst === 'shaker'))).toBe('X')
    expect(e0.some((e) => e.inst === 'conga')).toBe(false)
    expect(art(eventsAt(cumbia, 2, ALL).find((e) => e.inst === 'conga'))).toBe('h')
    expect(art(eventsAt(cumbia, 2, ALL).find((e) => e.inst === 'shaker'))).toBe('x')
    expect(eventsAt(cumbia, 6, ALL).some((e) => e.inst === 'claves')).toBe(true)
    expect(art(eventsAt(RHYTHMS[0], 0, ALL).find((e) => e.inst === 'guiro'))).toBe('x')
  })

  it('respects each layer independently', () => {
    const only = (k: keyof typeof ALL) => eventsAt(RHYTHMS[0], 0, { ...NONE, [k]: true }).map((e) => e.inst)
    expect(only('drum')).toEqual(expect.arrayContaining(['tambora', 'conga']))
    expect(only('shk')).toEqual(['guiro'])
    expect(only('bass')).toEqual(['bajo'])
    expect(only('lead')).toEqual(['lead'])
  })

  it('ignores negative (count-in) steps', () => {
    expect(eventsAt(RHYTHMS[0], -4, ALL)).toEqual([])
  })
})

describe('event keys', () => {
  it('every non-lead, non-bajo event has an art; bajo/lead have midi', () => {
    for (const r of RHYTHMS)
      for (let n = 0; n < 32; n++)
        for (const e of eventsAt(r, n, ALL)) {
          if (e.inst === 'lead' || e.inst === 'bajo') expect(typeof midi(e)).toBe('number')
          else expect(typeof art(e)).toBe('string')
        }
  })
})
