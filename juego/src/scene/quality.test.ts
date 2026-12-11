import { describe, expect, it } from 'vitest'
import { QualityGovernor, type QualityAction } from './quality'

function feed(g: QualityGovernor, dt: number, seconds: number): QualityAction[] {
  const out: QualityAction[] = []
  for (let t = 0; t < seconds; t += dt) out.push(g.push(dt))
  return out.filter((a) => a !== null)
}

describe('QualityGovernor', () => {
  it('does nothing at 60 fps', () => {
    expect(feed(new QualityGovernor(), 1 / 60, 20)).toEqual([])
  })

  it('does nothing before the window is full', () => {
    expect(feed(new QualityGovernor(), 1 / 15, 2.5)).toEqual([])
  })

  it('lowers pixel ratio first, then disables shadows, then stops', () => {
    expect(feed(new QualityGovernor(), 1 / 20, 30)).toEqual(['lowerPixelRatio', 'disableShadows'])
  })

  it('skips the pixel ratio step when already at 1', () => {
    const g = new QualityGovernor({ canLowerPixelRatio: false })
    expect(feed(g, 1 / 20, 10)).toEqual(['disableShadows'])
  })

  it('ignores long stalls', () => {
    const g = new QualityGovernor()
    for (let i = 0; i < 10; i++) expect(g.push(2)).toBeNull()
    expect(feed(g, 1 / 60, 6)).toEqual([])
  })

  it('measures a fresh window after each action', () => {
    const g = new QualityGovernor()
    expect(feed(g, 1 / 20, 3.2)).toEqual(['lowerPixelRatio'])
    expect(feed(g, 1 / 60, 10)).toEqual([])
  })
})
