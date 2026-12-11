import { describe, expect, it } from 'vitest'
import { springStep, type Spring } from './spring'

const HAIR = { k: 150, damping: 11 }

function run(s: Spring, seconds: number, dt: number, force = 0, target = 0): number {
  let peak = 0
  for (let t = 0; t < seconds; t += dt) {
    springStep(s, dt, { ...HAIR, target, force })
    peak = Math.max(peak, Math.abs(s.x))
  }
  return peak
}

describe('springStep', () => {
  it('stays at rest with no force', () => {
    const s: Spring = { x: 0, v: 0 }
    run(s, 2, 1 / 60)
    expect(s).toEqual({ x: 0, v: 0 })
  })

  it('settles back to the target after a kick', () => {
    const s: Spring = { x: 0, v: 3 }
    run(s, 3, 1 / 60)
    expect(Math.abs(s.x)).toBeLessThan(1e-3)
    expect(Math.abs(s.v)).toBeLessThan(1e-2)
  })

  it('follows a moving target', () => {
    const s: Spring = { x: 0, v: 0 }
    run(s, 3, 1 / 60, 0, 0.4)
    expect(s.x).toBeCloseTo(0.4, 3)
  })

  it('a constant force settles at force / k', () => {
    const s: Spring = { x: 0, v: 0 }
    run(s, 3, 1 / 60, 30)
    expect(s.x).toBeCloseTo(30 / HAIR.k, 3)
  })

  it('stays stable with long frames (dt clamped to 0.1 by the stage)', () => {
    const s: Spring = { x: 1, v: 0 }
    const peak = run(s, 5, 0.1)
    expect(peak).toBeLessThanOrEqual(1)
    expect(Math.abs(s.x)).toBeLessThan(1e-3)
  })

  it('ignores non-positive dt', () => {
    const s: Spring = { x: 0.5, v: 1 }
    springStep(s, 0, { ...HAIR })
    springStep(s, -1, { ...HAIR })
    expect(s).toEqual({ x: 0.5, v: 1 })
  })
})
