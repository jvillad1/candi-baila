import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { NumberKeyframeTrack, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack, type SkinnedMesh } from 'three'
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { rebind } from './doll-body'
import { BODY_BONES, rigFromSkeleton, type Motion, type RigInfo } from './motion'
import { bvhMotion, CMU_TO_UBC, easeInOut, headingOf, keepBodyRotations, meanAngle } from './retarget'
import { loadModel } from './test-doll'

const BVH = (f: string) => fileURLToPath(new URL(`../../public/bailes/${f}`, import.meta.url))

function worldOf(rig: RigInfo, m: Motion, f: number): { q: Quaternion[]; p: Vector3[] } {
  const q = rig.names.map(() => new Quaternion())
  const p = rig.names.map(() => new Vector3())
  for (let b = 0; b < rig.names.length; b++) {
    const arr = m.quats.get(b)
    if (arr) q[b].fromArray(arr, f * 4)
    else q[b].copy(rig.localQuat[b])
    const par = rig.parent[b]
    if (par < 0) {
      p[b].copy(rig.localPos[b])
      continue
    }
    p[b].copy(rig.localPos[b]).applyQuaternion(q[par]).add(p[par])
    q[b].premultiply(q[par])
  }
  return { q, p }
}

describe('bvhMotion', () => {
  let rig: RigInfo
  beforeAll(async () => {
    const { model, meshes } = await loadModel()
    rebind(model, meshes as SkinnedMesh[])
    rig = rigFromSkeleton(meshes[0].skeleton)
  })

  it('turns the Vuelta piece a full circle and keeps the arms off the body', () => {
    const bvh = new BVHLoader().parse(readFileSync(BVH('vuelta.bvh'), 'utf8'))
    const plain = bvhMotion(rig, bvh)
    const turned = bvhMotion(rig, bvh, { turn: 360, armOut: 25 })
    const pelvis = rig.index.get('pelvis')!
    const n = turned.frames
    const yaw = (m: Motion, f: number) =>
      headingOf(new Quaternion().fromArray(m.quats.get(pelvis)!, f * 4).multiply(rig.worldQuat[pelvis].clone().invert()))
    const half = Math.floor((n - 1) / 2)
    const diff = (a: number, b: number) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
    expect(diff(yaw(turned, half), yaw(plain, half))).toBeCloseTo(Math.PI, 0)
    expect(diff(yaw(turned, n - 1), yaw(plain, n - 1))).toBeLessThan(1e-3)
    // Arms out: the hands end up farther apart.
    const gap = (m: Motion) => {
      const w = worldOf(rig, m, half)
      return w.p[rig.index.get('hand_l')!].distanceTo(w.p[rig.index.get('hand_r')!])
    }
    expect(gap(turned)).toBeGreaterThan(gap(plain))
  })

  it('points every doll limb where the dancer points hers', () => {
    const bvh = new BVHLoader().parse(readFileSync(BVH('lado.bvh'), 'utf8'))
    const m = bvhMotion(rig, bvh)
    const pairs: [string, string][] = [
      ['thigh_l', 'calf_l'],
      ['calf_l', 'foot_l'],
      ['upperarm_r', 'lowerarm_r'],
      ['lowerarm_r', 'hand_r'],
      ['spine_01', 'spine_02'],
    ]
    const src = bvh.skeleton
    for (const f of [0, 20, 40]) {
      // Source world positions at frame f.
      const names = src.bones.map((b) => b.name)
      const tq = new Map(bvh.clip.tracks.map((t) => [t.name, t.values]))
      const wq: Quaternion[] = []
      const wp: Vector3[] = []
      src.bones.forEach((b, i) => {
        const tr = tq.get(`${b.name}.quaternion`)
        const q = tr ? new Quaternion().fromArray(tr, f * 4) : new Quaternion()
        const pi = b.parent ? names.indexOf(b.parent.name) : -1
        if (pi < 0) {
          wq[i] = q
          wp[i] = new Vector3().fromArray(tq.get(`${b.name}.position`)!, f * 3)
        } else {
          wq[i] = wq[pi].clone().multiply(q)
          wp[i] = b.position.clone().applyQuaternion(wq[pi]).add(wp[pi])
        }
      })
      const w = worldOf(rig, m, f)
      const srcDir = (a: string, b: string) =>
        wp[names.indexOf(CMU_TO_UBC[b])].clone().sub(wp[names.indexOf(CMU_TO_UBC[a])]).normalize()
      const dolDir = (a: string, b: string) => w.p[rig.index.get(b)!].clone().sub(w.p[rig.index.get(a)!]).normalize()
      // Same directions up to the common heading turn: compare angles between pairs of limbs.
      const ref = ['spine_01', 'spine_02'] as const
      for (const [a, b] of pairs) {
        const angS = srcDir(a, b).angleTo(srcDir(...ref))
        const angD = dolDir(a, b).angleTo(dolDir(...ref))
        expect(Math.abs(angS - angD), `${a} frame ${f}`).toBeLessThan(0.05)
        expect(Math.abs(srcDir(a, b).y - dolDir(a, b).y), `${a} up frame ${f}`).toBeLessThan(0.05)
      }
    }
  })
})

describe('retarget helpers', () => {
  it('maps every body bone to a CMU joint', () => {
    for (const b of BODY_BONES) expect(CMU_TO_UBC[b], b).toBeTruthy()
  })

  it('keeps only the body rotations of a UAL clip', () => {
    const q = [0, 0, 0, 1]
    const tracks = [
      new QuaternionKeyframeTrack('thigh_l.quaternion', [0], q),
      new QuaternionKeyframeTrack('index_01_l.quaternion', [0], q),
      new VectorKeyframeTrack('thigh_l.position', [0], [0, 1, 0]),
      new VectorKeyframeTrack('pelvis.position', [0], [0, 1, 0]),
      new VectorKeyframeTrack('pelvis.scale', [0], [1, 1, 1]),
      new NumberKeyframeTrack('root.morphTargetInfluences[0]', [0], [1]),
    ]
    expect(keepBodyRotations(tracks).map((t) => t.name)).toEqual(['thigh_l.quaternion'])
  })

  it('reads the heading of a turned body and averages angles across ±180°', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.7)
    expect(headingOf(q)).toBeCloseTo(0.7)
    expect(Math.abs(meanAngle([Math.PI - 0.1, -Math.PI + 0.1]))).toBeCloseTo(Math.PI)
  })

  it('eases a turn in and out', () => {
    expect(easeInOut(0)).toBe(0)
    expect(easeInOut(0.5)).toBe(0.5)
    expect(easeInOut(1)).toBe(1)
    expect(easeInOut(1.5)).toBe(1)
  })
})
