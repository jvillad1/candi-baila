import { describe, it, expect } from 'vitest'
import { addStep, removeAt, loopBars, stepForBar, danceAt, DANCE_BARS, type Train } from './train'

const empty = (): Train => Array(8).fill(null)

describe('train', () => {
  it('addStep fills the first empty car', () => {
    expect(addStep([null,null,null,null,null,null,null,null],3).train[0]).toBe(3)
    const r = addStep([1,null,2,null,null,null,null,null],4)
    expect(r.train[1]).toBe(4)
    expect(r.added).toBe(true)
  })
  it('addStep reports full train and does not mutate', () => {
    expect(addStep(Array(8).fill(1),2).added).toBe(false)
    const t = empty(); addStep(t, 1)
    expect(t).toEqual(empty())
  })
  it('removeAt empties a car', () => {
    expect(removeAt([1,2,3,null,null,null,null,null],1)[1]).toBeNull()
    expect(removeAt(empty(), 99)).toEqual(empty())
  })
  it('loopBars', () => {
    expect(loopBars([1,null,null,null,null,null,null,null])).toBe(4)
    expect(loopBars([null,null,null,null,5,null,null,null])).toBe(8)
    expect(loopBars(empty())).toBe(4)
  })
  it('stepForBar', () => {
    expect(stepForBar([1,2,null,null,null,null,null,null],5,4)).toBe(2)
    expect(stepForBar([1,2,null,null,null,null,null,null],0,4)).toBe(1)
    expect(stepForBar([1,2,null,null,null,null,null,null],-1,4)).toBe(null)
  })
  it('danceAt: count-in beats before bar 0', () => {
    const t: Train = [1,2,null,null,null,null,null,null]
    expect(danceAt(-16, t, 4)).toEqual({ kind: 'count', beat: 0 })
    expect(danceAt(-12.5, t, 4)).toEqual({ kind: 'count', beat: 0 })
    expect(danceAt(-4, t, 4)).toEqual({ kind: 'count', beat: 3 })
    expect(danceAt(-0.01, t, 4)).toEqual({ kind: 'count', beat: 3 })
  })
  it('danceAt: wagon and step of the bar, looping', () => {
    const t: Train = [1,2,null,null,null,null,null,null]
    expect(danceAt(0, t, 4)).toEqual({ kind: 'step', bar: 0, wagon: 0, step: 1 })
    expect(danceAt(31.9, t, 4)).toEqual({ kind: 'step', bar: 1, wagon: 1, step: 2 })
    expect(danceAt(16 * 2, t, 4)).toEqual({ kind: 'step', bar: 2, wagon: 2, step: null })
    expect(danceAt(16 * 5 + 3, t, 4)).toEqual({ kind: 'step', bar: 5, wagon: 1, step: 2 })
    expect(danceAt(16 * 13, [0,0,0,0,0,0,0,7], 8)).toEqual({ kind: 'step', bar: 13, wagon: 5, step: 0 })
  })
  it('danceAt: ends after 32 bars', () => {
    const t: Train = [1,null,null,null,null,null,null,null]
    expect(DANCE_BARS).toBe(32)
    expect(danceAt(16 * 32 - 0.01, t, 4).kind).toBe('step')
    expect(danceAt(16 * 32, t, 4)).toEqual({ kind: 'end' })
  })
})
