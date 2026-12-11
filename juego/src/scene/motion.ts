// Rig-independent motion data and its baking into clips for the doll.
// A Motion holds local bone rotations per frame plus how high the hips float above the
// floor ("lift") and a small side/front sway. Baking plants the lowest foot on the floor,
// so no clip can push the feet through it, and the root never moves.
import {
  AnimationClip,
  Matrix4,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
  type Skeleton,
} from 'three'

/** Bones every dance clip animates (fingers stay at rest). */
export const BODY_BONES = [
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'Head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
] as const

/** Joints that touch the floor; the lowest one (relative to its rest height) is planted. */
const CONTACTS = ['foot_l', 'ball_l', 'foot_r', 'ball_r']
/** Largest hip sway, in model units (the doll's root is scaled by 0.6 on top of this). */
export const SWAY_MAX = 0.12

/** Rest (bind) pose of a skeleton, parents before children, in model space. */
export interface RigInfo {
  names: string[]
  parent: number[]
  localPos: Vector3[]
  localQuat: Quaternion[]
  worldQuat: Quaternion[]
  worldPos: Vector3[]
  index: Map<string, number>
}

export interface Motion {
  fps: number
  /** samples; the clip lasts (frames - 1) / fps and the last sample equals the first */
  frames: number
  /** local rotation per bone index, frames × 4 */
  quats: Map<number, Float32Array>
  /** hip height above the planted pose, model units, per frame */
  lift: Float32Array
  /** hip x/z offset, model units, frames × 2 */
  sway: Float32Array
}

/** Builds the rest pose from the skeleton's bind matrices (model space). */
export function rigFromSkeleton(skeleton: Skeleton): RigInfo {
  const bones = skeleton.bones
  const depth = (i: number): number => {
    let d = 0
    for (let p = bones[i].parent; p && bones.includes(p as never); p = p.parent) d++
    return d
  }
  const order = bones.map((_, i) => i).sort((a, b) => depth(a) - depth(b))
  const world = order.map((i) => skeleton.boneInverses[i].clone().invert())
  const names = order.map((i) => bones[i].name)
  const index = new Map(names.map((n, i) => [n, i]))
  const parent = order.map((i) => {
    const p = bones[i].parent
    return p ? (index.get(p.name) ?? -1) : -1
  })
  return rigFromWorld(names, parent, world)
}

/** Rest pose from world matrices given parents-first. */
export function rigFromWorld(names: string[], parent: number[], world: Matrix4[]): RigInfo {
  const localPos: Vector3[] = []
  const localQuat: Quaternion[] = []
  const worldQuat: Quaternion[] = []
  const worldPos: Vector3[] = []
  const m = new Matrix4()
  const s = new Vector3()
  world.forEach((w, i) => {
    const wp = new Vector3()
    const wq = new Quaternion()
    w.decompose(wp, wq, s)
    worldPos.push(wp)
    worldQuat.push(wq)
    const lp = new Vector3()
    const lq = new Quaternion()
    if (parent[i] < 0) m.copy(w)
    else m.copy(world[parent[i]]).invert().multiply(w)
    m.decompose(lp, lq, s)
    localPos.push(lp)
    localQuat.push(lq)
  })
  return { names, parent, localPos, localQuat, worldQuat, worldPos, index: new Map(names.map((n, i) => [n, i])) }
}

/** Empty motion of `frames` samples with every body bone at rest. */
export function restMotion(rig: RigInfo, frames: number, fps: number): Motion {
  const quats = new Map<number, Float32Array>()
  for (const name of BODY_BONES) {
    const b = rig.index.get(name)
    if (b === undefined) continue
    const arr = new Float32Array(frames * 4)
    for (let f = 0; f < frames; f++) rig.localQuat[b].toArray(arr, f * 4)
    quats.set(b, arr)
  }
  return { fps, frames, quats, lift: new Float32Array(frames), sway: new Float32Array(frames * 2) }
}

/**
 * Fills the motion from world-space rotation deltas: a driven bone's world rotation is
 * delta × its rest world rotation; undriven bones keep their rest local rotation.
 */
export function applyWorldDeltas(
  rig: RigInfo,
  m: Motion,
  deltaAt: (frame: number, bone: string) => Quaternion | null,
): void {
  const n = rig.names.length
  const world = Array.from({ length: n }, () => new Quaternion())
  const local = new Quaternion()
  const inv = new Quaternion()
  for (let f = 0; f < m.frames; f++) {
    for (let b = 0; b < n; b++) {
      const p = rig.parent[b]
      const d = deltaAt(f, rig.names[b])
      if (d) world[b].copy(d).multiply(rig.worldQuat[b])
      else if (p < 0) world[b].copy(rig.localQuat[b])
      else world[b].copy(world[p]).multiply(rig.localQuat[b])
      const arr = m.quats.get(b)
      if (!arr) continue
      if (p < 0) local.copy(world[b])
      else local.copy(inv.copy(world[p]).invert()).multiply(world[b])
      local.normalize().toArray(arr, f * 4)
    }
  }
}

/** Makes the last frame equal the first by spreading the difference over the clip. */
export function makeLoop(m: Motion): void {
  const n = m.frames
  if (n < 2) return
  const q0 = new Quaternion()
  const qn = new Quaternion()
  const corr = new Quaternion()
  const step = new Quaternion()
  const q = new Quaternion()
  const id = new Quaternion()
  for (const arr of m.quats.values()) {
    q0.fromArray(arr, 0)
    qn.fromArray(arr, (n - 1) * 4)
    corr.copy(qn).invert().multiply(q0)
    if (corr.w < 0) corr.set(-corr.x, -corr.y, -corr.z, -corr.w)
    for (let f = 1; f < n; f++) {
      step.copy(id).slerp(corr, f / (n - 1))
      q.fromArray(arr, f * 4).multiply(step).normalize().toArray(arr, f * 4)
    }
  }
  loopScalars(m.lift, 1, n)
  loopScalars(m.sway, 2, n)
}

function loopScalars(a: Float32Array, size: number, n: number): void {
  for (let k = 0; k < size; k++) {
    const diff = a[k] - a[(n - 1) * size + k]
    for (let f = 1; f < n; f++) a[f * size + k] += (diff * f) / (n - 1)
  }
}

/** World positions of every bone for one frame (rest offsets, motion rotations). */
function forward(rig: RigInfo, m: Motion, f: number, pelvisOffset: Vector3, out: Vector3[], wq: Quaternion[]): void {
  const pelvis = rig.index.get('pelvis')
  const v = new Vector3()
  for (let b = 0; b < rig.names.length; b++) {
    const arr = m.quats.get(b)
    if (arr) wq[b].fromArray(arr, f * 4)
    else wq[b].copy(rig.localQuat[b])
    const p = rig.parent[b]
    if (p < 0) {
      out[b].copy(rig.localPos[b])
      continue
    }
    out[b].copy(v.copy(rig.localPos[b]).applyQuaternion(wq[p])).add(out[p])
    if (b === pelvis) out[b].add(pelvisOffset)
    wq[b].premultiply(wq[p])
  }
}

/**
 * Bakes a motion into a clip for the rig: quaternion tracks for the body bones and a
 * pelvis position track that plants the lowest foot and adds the lift and sway.
 */
export function toClip(rig: RigInfo, m: Motion, name: string): AnimationClip {
  const n = m.frames
  const pelvis = rig.index.get('pelvis')!
  const pParent = rig.parent[pelvis]
  const toParent = pParent < 0 ? new Quaternion() : rig.worldQuat[pParent].clone().invert()
  const contacts = CONTACTS.map((c) => rig.index.get(c)).filter((i): i is number => i !== undefined)
  const pos = rig.names.map(() => new Vector3())
  const wq = rig.names.map(() => new Quaternion())
  const times = new Float32Array(n)
  const pelvisPos = new Float32Array(n * 3)
  const offset = new Vector3()
  for (let f = 0; f < n; f++) {
    times[f] = f / m.fps
    const sx = Math.max(-SWAY_MAX, Math.min(SWAY_MAX, m.sway[f * 2]))
    const sz = Math.max(-SWAY_MAX, Math.min(SWAY_MAX, m.sway[f * 2 + 1]))
    offset.set(sx, 0, sz)
    forward(rig, m, f, offset, pos, wq)
    let low = Infinity
    for (const c of contacts) low = Math.min(low, pos[c].y - rig.worldPos[c].y)
    offset.y = (contacts.length ? -low : 0) + Math.max(0, m.lift[f])
    offset.applyQuaternion(toParent).add(rig.localPos[pelvis])
    offset.toArray(pelvisPos, f * 3)
  }
  const tracks: (QuaternionKeyframeTrack | VectorKeyframeTrack)[] = []
  for (const [b, arr] of m.quats) tracks.push(new QuaternionKeyframeTrack(`${rig.names[b]}.quaternion`, times, arr))
  tracks.push(new VectorKeyframeTrack('pelvis.position', times, pelvisPos))
  return new AnimationClip(name, (n - 1) / m.fps, tracks)
}

/**
 * Per frame of a baked clip, how far the lowest contact joint is above its rest height
 * (0 = a foot on the floor, < 0 = through it). For tests and the debug page.
 */
export function contactHeights(rig: RigInfo, clip: AnimationClip): number[] {
  const pelvis = rig.index.get('pelvis')!
  const pTrack = clip.tracks.find((t) => t.name === 'pelvis.position')!
  const n = pTrack.times.length
  const m: Motion = {
    fps: 1,
    frames: n,
    quats: new Map(),
    lift: new Float32Array(n),
    sway: new Float32Array(n * 2),
  }
  for (const t of clip.tracks) {
    if (!t.name.endsWith('.quaternion')) continue
    const b = rig.index.get(t.name.slice(0, -'.quaternion'.length))
    if (b !== undefined) m.quats.set(b, t.values as Float32Array)
  }
  const pParent = rig.parent[pelvis]
  const toWorld = pParent < 0 ? new Quaternion() : rig.worldQuat[pParent]
  const pos = rig.names.map(() => new Vector3())
  const wq = rig.names.map(() => new Quaternion())
  const contacts = CONTACTS.map((c) => rig.index.get(c)).filter((i): i is number => i !== undefined)
  const lows: number[] = []
  const off = new Vector3()
  for (let f = 0; f < n; f++) {
    off.fromArray(pTrack.values, f * 3).sub(rig.localPos[pelvis]).applyQuaternion(toWorld)
    forward(rig, m, f, off, pos, wq)
    lows.push(Math.min(...contacts.map((c) => pos[c].y - rig.worldPos[c].y)))
  }
  return lows
}
