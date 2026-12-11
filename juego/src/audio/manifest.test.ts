import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Manifest } from './samples'

const dir = join(__dirname, '../../public/sonidos')
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest

const required: Record<string, string[]> = {
  conga: ['o', 'l', 's', 'h'],
  tambora: ['x'],
  claves: ['x'],
  shaker: ['x', 'X'],
  guiro: ['x'],
  palmas: ['x'],
  zapateo: ['x'],
}

function size(d: string): number {
  return readdirSync(d).reduce((s, n) => {
    const p = join(d, n)
    return s + (statSync(p).isDirectory() ? size(p) : statSync(p).size)
  }, 0)
}

describe('sample manifest', () => {
  for (const [inst, arts] of Object.entries(required))
    for (const art of arts)
      it(`${inst}/${art} has at least one existing file`, () => {
        const files = manifest[inst]?.arts?.[art] ?? []
        expect(files.length).toBeGreaterThanOrEqual(1)
        for (const f of files) expect(existsSync(join(dir, f))).toBe(true)
      })

  for (const inst of ['bajo', 'flauta', 'marimba'])
    it(`${inst} has at least 5 notes`, () => {
      const notes = Object.values(manifest[inst]?.notes ?? {})
      expect(notes.length).toBeGreaterThanOrEqual(5)
      for (const f of notes) expect(existsSync(join(dir, f))).toBe(true)
    })

  it('weighs under 25 MB', () => {
    expect(size(dir)).toBeLessThan(25 * 1024 * 1024)
  })
})
