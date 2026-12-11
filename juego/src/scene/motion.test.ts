import { Matrix4, Quaternion, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { applyWorldDeltas, makeLoop, restMotion, rigFromWorld, SWAY_MAX, toClip, type RigInfo } from './motion'

/** Hips at 1 m, straight legs of 0.5 + 0.45 m, feet 0.05 m above the floor. */
function tinyRig(): RigInfo {
  const at = (x: number, y: number, z = 0) => new Matrix4().makeTranslation(x, y, z)
  const names = ['root', 'pelvis', 'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r']
  const parent = [-1, 0, 1, 2, 3, 4, 1, 6, 7, 8]
  const world = [
    at(0, 0),
    at(0, 1),
    at(0.1, 1),
    at(0.1, 0.5),
    at(0.1, 0.05),
    at(0.1, 0.02, 0.1),
    at(-0.1, 1),
    at(-0.1, 0.5),
    at(-0.1, 0.05),
    at(-0.1, 0.02, 0.1),
  ]
  return rigFromWorld(names, parent, world)
}

const rotX = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (deg * Math.PI) / 180)

function pelvisY(clip: ReturnType<typeof toClip>, frame: number): number {
  return clip.tracks.find((t) => t.name === 'pelvis.position')!.values[frame * 3 + 1]
}

describe('rigFromWorld', () => {
  it('derives local offsets from world matrices', () => {
    const rig = tinyRig()
    expect(rig.localPos[rig.index.get('calf_l')!].toArray()).toEqual([0, -0.5, 0])
    expect(rig.worldPos[rig.index.get('foot_r')!].y).toBeCloseTo(0.05)
  })
})

describe('toClip', () => {
  it('keeps a standing pose where it is', () => {
    const rig = tinyRig()
    const clip = toClip(rig, restMotion(rig, 2, 30), 'rest')
    expect(pelvisY(clip, 0)).toBeCloseTo(1)
  })

  it('lowers the hips when both knees bend, so the feet stay on the floor', () => {
    const rig = tinyRig()
    const m = restMotion(rig, 1, 30)
    // Thighs 60° forward, shins back to vertical: the hips must drop by 0.5·(1 − cos 60°).
    applyWorldDeltas(rig, m, (_, bone) => (bone.startsWith('thigh') ? rotX(-60) : bone.startsWith('calf') ? rotX(0) : null))
    expect(pelvisY(toClip(rig, m, 'sit'), 0)).toBeCloseTo(1 - 0.25, 4)
  })

  it('plants the standing foot when the other leg lifts, and adds the lift of a jump', () => {
    const rig = tinyRig()
    const m = restMotion(rig, 2, 30)
    applyWorldDeltas(rig, m, (_, bone) => (bone === 'thigh_l' ? rotX(-90) : null))
    m.lift[1] = 0.2
    const clip = toClip(rig, m, 'knee up')
    expect(pelvisY(clip, 0)).toBeCloseTo(1)
    expect(pelvisY(clip, 1)).toBeCloseTo(1.2)
  })

  it('clamps the sway and never animates the root', () => {
    const rig = tinyRig()
    const m = restMotion(rig, 1, 30)
    m.sway[0] = 5
    const clip = toClip(rig, m, 'sway')
    expect(clip.tracks.find((t) => t.name === 'pelvis.position')!.values[0]).toBeCloseTo(SWAY_MAX)
    expect(clip.tracks.some((t) => t.name.startsWith('root'))).toBe(false)
  })
})

describe('makeLoop', () => {
  it('ends on the first pose without moving the first frame', () => {
    const rig = tinyRig()
    const m = restMotion(rig, 11, 30)
    applyWorldDeltas(rig, m, (f, bone) => (bone === 'thigh_l' ? rotX(-3 * f) : null))
    m.lift.forEach((_, i) => (m.lift[i] = i * 0.01))
    const thigh = m.quats.get(rig.index.get('thigh_l')!)!
    const first = new Quaternion().fromArray(thigh, 0)
    makeLoop(m)
    const a = new Quaternion().fromArray(thigh, 0)
    const z = new Quaternion().fromArray(thigh, 40)
    expect(a.angleTo(first)).toBeCloseTo(0)
    expect(z.angleTo(first)).toBeCloseTo(0)
    expect(m.lift[10]).toBeCloseTo(m.lift[0])
    // a steady drift (3° per frame here) is taken out completely
    expect(new Quaternion().fromArray(thigh, 20).angleTo(first)).toBeCloseTo(0, 5)
  })
})
