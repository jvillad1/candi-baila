import { describe, it, expect } from 'vitest'
import { addStep, removeAt, loopBars, stepForBar, type Train } from './train'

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
})
