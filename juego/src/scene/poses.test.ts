import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { KEYED, poseAt, poseDeltas, type KeyedDance } from './poses'
import { STEPS } from './steps'

describe('keyed dances', () => {
  it('exist for every hand-keyed step, plus the party', () => {
    for (const s of STEPS) if (s.src.kind === 'keyed') expect(KEYED[s.src.clip], s.name).toBeDefined()
    expect(KEYED.party.loop).toBe(false)
  })

  it('loop smoothly: the pose at the end of the loop is the pose at its start', () => {
    for (const [name, d] of Object.entries(KEYED)) {
      if (!d.loop) continue
      const a = poseAt(d, 0)
      const b = poseAt(d, d.beats - 1e-6)
      expect(b.legL[2], name).toBeCloseTo(a.legL[2], 2)
      expect(b.armL[1], name).toBeCloseTo(a.armL[1], 2)
    }
  })

  it('passes through every key', () => {
    const d: KeyedDance = {
      beats: 2,
      loop: true,
      keys: [
        { beat: 0, pose: { elbowL: 10 } },
        { beat: 1, pose: { elbowL: 90 } },
      ],
    }
    expect(poseAt(d, 1).elbowL).toBeCloseTo(90)
    expect(poseAt(d, 2).elbowL).toBeCloseTo(10)
    expect(poseAt(d, 0.5).elbowL).toBeCloseTo(50)
  })

  it('holds the last key of a dance that does not loop', () => {
    expect(poseAt(KEYED.party, 99).armL).toEqual(poseAt(KEYED.party, 8).armL)
  })

  it('stamps on every beat in Zapateo: a knee is up between beats, both feet down on them', () => {
    const z = KEYED.zapateo
    for (const beat of [0, 1, 2, 3]) {
      const on = poseAt(z, beat)
      const off = poseAt(z, beat + 0.55)
      expect(Math.max(on.legL[0], on.legR[0])).toBeLessThan(10)
      expect(Math.max(off.legL[0], off.legR[0])).toBeGreaterThan(60)
    }
  })

  it('points an arm the way the pose says (rest T-pose arm is +x)', () => {
    const p = poseAt({ beats: 1, loop: true, keys: [{ beat: 0, pose: { armL: [0, 1, 0], armR: [0, 0, 1] } }] }, 0)
    const d = poseDeltas(p)
    expect(new Vector3(1, 0, 0).applyQuaternion(d.get('upperarm_l')!).y).toBeCloseTo(1)
    expect(new Vector3(-1, 0, 0).applyQuaternion(d.get('upperarm_r')!).z).toBeCloseTo(1)
  })
})
