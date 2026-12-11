import { describe, expect, it } from 'vitest'
import { STEPS, timeScaleFor } from './steps'

describe('STEPS', () => {
  it('has the 8 demo steps in order, with their sounds', () => {
    expect(STEPS).toHaveLength(8)
    expect(STEPS.map((s) => s.name)).toEqual([
      'Salto',
      'Vuelta',
      'Meneo',
      'Palmas',
      'Zapateo',
      'Manos arriba',
      'Abajo',
      'Lado a lado',
    ])
    expect(STEPS[3].sound).toBe('palmas')
    expect(STEPS[4].sound).toBe('zapateo')
    expect(STEPS.filter((s) => s.sound).length).toBe(2)
  })

  it('uses the demo colours', () => {
    expect(STEPS.map((s) => s.color)).toEqual([
      '#ff8a3d',
      '#b98bff',
      '#2ed3c6',
      '#ffd23f',
      '#ff6b7d',
      '#58b0ff',
      '#86de5a',
      '#ff8fd0',
    ])
  })

  it('lasts whole beats that fit in one or two bars', () => {
    for (const s of STEPS) expect([4, 8]).toContain(s.beats)
  })
})

describe('timeScaleFor', () => {
  it('stretches a clip so it lasts `beats` beats of the bar', () => {
    expect(timeScaleFor(2, 4, 2)).toBe(1)
    expect(timeScaleFor(1, 2, 2)).toBe(1)
    expect(timeScaleFor(3, 4, 2)).toBeCloseTo(1.5)
    expect(timeScaleFor(2, 8, 2)).toBeCloseTo(0.5)
  })
})
