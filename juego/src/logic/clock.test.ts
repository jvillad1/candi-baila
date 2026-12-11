import { describe, it, expect } from 'vitest'
import { MusicClock } from './clock'

describe('MusicClock', () => {
  it('positions and retimes without jumping', () => {
    const c = new MusicClock(120, 1); c.start(10, -16)
    expect(c.position(10)).toBe(-16); expect(c.stepDur()).toBeCloseTo(0.125)
    c.retime(11, 120, 1.2); expect(c.position(11)).toBeCloseTo(-8)
    expect(c.stepDur()).toBeCloseTo(0.125 / 1.2)
    expect(c.position(12)).toBeCloseTo(-8 + 1.2 * 8)
  })
  it('stepTime is the inverse of position', () => {
    const c = new MusicClock(100, 0.8); c.start(5, 0)
    expect(c.position(c.stepTime(7))).toBeCloseTo(7)
    c.retime(6, 100, 1.2)
    expect(c.position(c.stepTime(20))).toBeCloseTo(20)
  })
})
