import { describe, it, expect } from 'vitest'
import { loadSave, writeSave, type SaveV1 } from './save'

const fake = (d: Record<string, string>) => ({ getItem: (k: string) => d[k] ?? null })
const nulls = Array(8).fill(null)

describe('save', () => {
  it('migrates the demo format', () => {
    const demo = {train:[2,null,null,null,null,null,null,null],rhythm:0,layers:{drum:true,shk:false,bass:true,lead:true},speed:2,dress:1,hora:2,wx:600,yt:{id:'abc',bpm:120,off:3}}
    expect(loadSave(fake({'candi-demo':JSON.stringify(demo)}))).toMatchObject({v:1,train:demo.train,rhythm:0,speed:2,dress:1,hora:2,yt:demo.yt,layers:demo.layers})
  })
  it('falls back to defaults on broken JSON', () => {
    const s = loadSave(fake({'candi-demo':'{roto'}))
    expect(s.train).toEqual(nulls)
    expect(s).toMatchObject({v:1,rhythm:1,speed:1,dress:0,hora:0,layers:{drum:true,shk:true,bass:true,lead:true}})
    expect(s.yt).toBeUndefined()
  })
  it('validates each field separately', () => {
    const s = loadSave(fake({'candi-baila-v1':JSON.stringify({v:1,train:[9,9],speed:2,dress:7,rhythm:'x'})}))
    expect(s.train).toHaveLength(8)
    expect(s.speed).toBe(2)
    expect(s.dress).toBe(0)
    expect(s.rhythm).toBe(1)
  })
  it('accepts only the 4 rhythms (0..3)', () => {
    const at = (rhythm: unknown) => loadSave(fake({'candi-baila-v1':JSON.stringify({rhythm})})).rhythm
    expect(at(3)).toBe(3)
    expect(at(0)).toBe(0)
    expect(at(4)).toBe(1)
    expect(at(-1)).toBe(1)
  })
  it('prefers v1 key over demo key; round-trips', () => {
    const saved: Record<string,string> = {}
    const s: SaveV1 = {v:1,train:[3,null,null,null,null,null,null,null],rhythm:2,layers:{drum:false,shk:true,bass:true,lead:false},speed:0,dress:3,hora:1,yt:{id:'z',bpm:90,off:0}}
    writeSave({ setItem: (k, v) => { saved[k] = v } }, s)
    saved['candi-demo'] = JSON.stringify({train:[1]})
    expect(loadSave(fake(saved))).toEqual(s)
  })
  it('rejects bad yt and survives throwing storage', () => {
    expect(loadSave(fake({'candi-demo':JSON.stringify({yt:{id:1}})})).yt).toBeUndefined()
    expect(loadSave({ getItem: () => { throw new Error('x') } }).train).toEqual(nulls)
  })
})
