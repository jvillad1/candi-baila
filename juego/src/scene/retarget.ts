// Turns source animations (CMU BVH mocap, Quaternius UAL clips) into Motions for the doll.
// The mocap is retargeted by world-space rotation transfer (the same maths as three's
// SkeletonUtils.retargetClip with localOffsets): a doll bone's world rotation is the
// dancer's world rotation times a fixed offset taken from the two rest poses. It is done
// here rather than with retargetClip because the CMU rest pose stands with the legs apart
// (the offset must also re-aim each limb), retargetClip needs a scene-less target with
// parents listed first and names its tracks `.bones[x]`, and the hips height is computed
// separately (see motion.ts: the lowest foot is planted on the floor).
import {
  LinearInterpolant,
  Quaternion,
  QuaternionLinearInterpolant,
  Vector3,
  type AnimationClip,
  type KeyframeTrack,
  type Object3D,
  type Skeleton,
} from 'three'
import { applyWorldDeltas, BODY_BONES, restMotion, type Motion, type RigInfo } from './motion'

/** Doll (UBC) bone ← CMU BVH joint. */
export const CMU_TO_UBC: Record<string, string> = {
  pelvis: 'Hips',
  spine_01: 'LowerBack',
  spine_02: 'Spine',
  spine_03: 'Spine1',
  neck_01: 'Neck1',
  Head: 'Head',
  clavicle_l: 'LeftShoulder',
  upperarm_l: 'LeftArm',
  lowerarm_l: 'LeftForeArm',
  hand_l: 'LeftHand',
  clavicle_r: 'RightShoulder',
  upperarm_r: 'RightArm',
  lowerarm_r: 'RightForeArm',
  hand_r: 'RightHand',
  thigh_l: 'LeftUpLeg',
  calf_l: 'LeftLeg',
  foot_l: 'LeftFoot',
  ball_l: 'LeftToeBase',
  thigh_r: 'RightUpLeg',
  calf_r: 'RightLeg',
  foot_r: 'RightFoot',
  ball_r: 'RightToeBase',
}

/**
 * Bones whose rest direction (towards this child) is matched to the source's, so a
 * source standing with its legs apart (CMU rest pose) maps to straight doll legs.
 */
const AIM_CHILD: Record<string, string> = {
  spine_01: 'spine_02',
  spine_02: 'spine_03',
  spine_03: 'neck_01',
  neck_01: 'Head',
  clavicle_l: 'upperarm_l',
  upperarm_l: 'lowerarm_l',
  lowerarm_l: 'hand_l',
  clavicle_r: 'upperarm_r',
  upperarm_r: 'lowerarm_r',
  lowerarm_r: 'hand_r',
  thigh_l: 'calf_l',
  calf_l: 'foot_l',
  foot_l: 'ball_l',
  thigh_r: 'calf_r',
  calf_r: 'foot_r',
  foot_r: 'ball_r',
}

const SOURCE_CONTACTS = ['LeftFoot', 'LeftToeBase', 'RightFoot', 'RightToeBase']
const Y = new Vector3(0, 1, 0)

/** Keeps only the rotation tracks of the body bones (UAL clips also carry adult bone lengths). */
export function keepBodyRotations(tracks: KeyframeTrack[]): KeyframeTrack[] {
  const body = new Set<string>(BODY_BONES)
  return tracks.filter((t) => t.name.endsWith('.quaternion') && body.has(t.name.slice(0, -'.quaternion'.length)))
}

function interpolant(t: KeyframeTrack): LinearInterpolant | QuaternionLinearInterpolant {
  const size = t.getValueSize()
  const out = new Float32Array(size)
  return t.name.endsWith('.quaternion')
    ? new QuaternionLinearInterpolant(t.times, t.values, size, out)
    : new LinearInterpolant(t.times, t.values, size, out)
}

/** A source skeleton sampled per frame: world transforms, and its rest pose. */
interface SourceFrames {
  frames: number
  worldQuat: (f: number, name: string) => Quaternion
  worldPos: (f: number, name: string) => Vector3
  restPos: (name: string) => Vector3
}

function legLength(pos: (name: string) => Vector3, hip: string, knee: string, ankle: string): number {
  return pos(hip).distanceTo(pos(knee)) + pos(knee).distanceTo(pos(ankle))
}

/** Heading (rotation about Y) of a hips rotation: where its +Z points on the floor. */
export function headingOf(q: Quaternion): number {
  const fwd = new Vector3(0, 0, 1).applyQuaternion(q)
  return Math.atan2(fwd.x, fwd.z)
}

/** Circular mean of angles. */
export function meanAngle(a: number[]): number {
  let s = 0
  let c = 0
  for (const x of a) {
    s += Math.sin(x)
    c += Math.cos(x)
  }
  return Math.atan2(s, c)
}

export interface BvhOptions {
  /** face the camera at the first frame instead of on average */
  faceAtStart?: boolean
  /** extra turn about the vertical over one loop, degrees (eased in and out) */
  turn?: number
  /** swing both arms this many degrees away from the body (a child's arms are shorter) */
  armOut?: number
  /** scale of the hips' side/front sway (default 1) */
  swayScale?: number
}

/** 0→1 with zero speed at both ends. */
export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

const ARM_BONES: Record<string, 1 | -1> = {
  upperarm_l: 1,
  lowerarm_l: 1,
  hand_l: 1,
  upperarm_r: -1,
  lowerarm_r: -1,
  hand_r: -1,
}

/** Retargets a parsed BVH (three's BVHLoader result) onto the doll rig as a Motion. */
export function bvhMotion(rig: RigInfo, bvh: { skeleton: Skeleton; clip: AnimationClip }, opts: BvhOptions = {}): Motion {
  const src = sampleBvh(bvh)
  const n = src.frames
  const fps = (n - 1) / bvh.clip.duration
  const m = restMotion(rig, n, fps)

  // Face the camera: undo the dancer's heading (on average, or at the start for turns).
  const headings = Array.from({ length: n }, (_, f) => headingOf(src.worldQuat(f, 'Hips')))
  const face = new Quaternion().setFromAxisAngle(Y, -(opts.faceAtStart ? headings[0] : meanAngle(headings)))

  // Rest directions: source rest has identity rotations (BVH), offsets give its directions.
  const aim = new Map<string, Quaternion>()
  for (const [bone, child] of Object.entries(AIM_CHILD)) {
    const b = rig.index.get(bone)
    const c = rig.index.get(child)
    if (b === undefined || c === undefined) continue
    const dt = rig.worldPos[c].clone().sub(rig.worldPos[b]).normalize()
    const ds = src.restPos(CMU_TO_UBC[child]).sub(src.restPos(CMU_TO_UBC[bone])).normalize()
    aim.set(bone, new Quaternion().setFromUnitVectors(dt, ds))
  }

  const turnAt = (f: number): Quaternion =>
    new Quaternion().setFromAxisAngle(Y, (((opts.turn ?? 0) * Math.PI) / 180) * easeInOut(f / (n - 1)))
  const turns = Array.from({ length: n }, (_, f) => turnAt(f).multiply(face))
  const armOut = ((opts.armOut ?? 0) * Math.PI) / 180
  const chestFwd = new Vector3()
  const out = new Quaternion()
  const delta = new Quaternion()
  applyWorldDeltas(rig, m, (f, bone) => {
    const s = CMU_TO_UBC[bone]
    if (!s) return null
    delta.copy(turns[f]).multiply(src.worldQuat(f, s))
    const a = aim.get(bone)
    if (a) delta.multiply(a)
    const side = ARM_BONES[bone]
    if (side && armOut) {
      // Rigidly swing the whole arm outwards about the chest's forward axis.
      chestFwd.set(0, 0, 1).applyQuaternion(src.worldQuat(f, 'Spine1')).applyQuaternion(turns[f])
      delta.premultiply(out.setFromAxisAngle(chestFwd, side * armOut))
    }
    return delta
  })

  // Hips height above the floor (jumps) and sway, scaled to the doll's legs.
  const rigPos = (name: string): Vector3 => rig.worldPos[rig.index.get(name)!]
  const ratio = legLength(rigPos, 'thigh_l', 'calf_l', 'foot_l') / legLength(src.restPos, 'LeftUpLeg', 'LeftLeg', 'LeftFoot')
  const floor = SOURCE_CONTACTS.map((j) => Math.min(...Array.from({ length: n }, (_, f) => src.worldPos(f, j).y)))
  const hips = Array.from({ length: n }, (_, f) => src.worldPos(f, 'Hips').clone().applyQuaternion(face))
  const mean = hips.reduce((a, p) => a.add(p), new Vector3()).divideScalar(n)
  const swayScale = ratio * (opts.swayScale ?? 1)
  for (let f = 0; f < n; f++) {
    const up = Math.min(...SOURCE_CONTACTS.map((j, k) => src.worldPos(f, j).y - floor[k]))
    m.lift[f] = up * ratio
    const sway = hips[f].sub(mean).multiplyScalar(swayScale).applyQuaternion(turnAt(f))
    m.sway[f * 2] = sway.x
    m.sway[f * 2 + 1] = sway.z
  }
  return m
}

/** Forward kinematics of every BVH frame (tracks are sampled once per frame). */
function sampleBvh(bvh: { skeleton: Skeleton; clip: AnimationClip }): SourceFrames {
  const bones = bvh.skeleton.bones
  const names = bones.map((b) => b.name)
  const idx = new Map(names.map((n, i) => [n, i]))
  const parent = bones.map((b) => (b.parent ? (idx.get(b.parent.name) ?? -1) : -1))
  const quatTrack = new Map<number, ArrayLike<number>>()
  let hipsPos: ArrayLike<number> | null = null
  let frames = 0
  for (const t of bvh.clip.tracks) {
    const [bone, prop] = t.name.split('.')
    const i = idx.get(bone)
    if (i === undefined) continue
    if (prop === 'quaternion') quatTrack.set(i, t.values)
    if (prop === 'position' && parent[i] < 0) hipsPos = t.values
    frames = Math.max(frames, t.times.length)
  }
  const restWorld = bones.map(() => new Vector3())
  bones.forEach((b, i) => {
    restWorld[i].copy(b.position)
    if (parent[i] >= 0) restWorld[i].add(restWorld[parent[i]])
  })
  // World transforms for all frames.
  const wq = Array.from({ length: frames }, () => bones.map(() => new Quaternion()))
  const wp = Array.from({ length: frames }, () => bones.map(() => new Vector3()))
  const v = new Vector3()
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < bones.length; i++) {
      const tr = quatTrack.get(i)
      const q = wq[f][i]
      if (tr) q.fromArray(tr as number[], f * 4)
      const p = parent[i]
      if (p < 0) {
        if (hipsPos) wp[f][i].fromArray(hipsPos as number[], f * 3)
        else wp[f][i].copy(bones[i].position)
        continue
      }
      wp[f][i].copy(v.copy(bones[i].position).applyQuaternion(wq[f][p])).add(wp[f][p])
      q.premultiply(wq[f][p])
    }
  }
  const at = (name: string): number => {
    const i = idx.get(name)
    if (i === undefined) throw new Error(`bvh: missing joint ${name}`)
    return i
  }
  return {
    frames,
    worldQuat: (f, name) => wq[f][at(name)],
    worldPos: (f, name) => wp[f][at(name)],
    restPos: (name) => restWorld[at(name)].clone(),
  }
}

/**
 * A UAL clip (same rig as the doll) as a Motion: rotations only, resampled at `fps`;
 * the lift comes from the source skeleton's feet (`ual` = its node hierarchy at rest).
 */
export function ualMotion(rig: RigInfo, clip: AnimationClip, ual: Object3D, fps = 30): Motion {
  const n = Math.max(2, Math.round(clip.duration * fps) + 1)
  const m = restMotion(rig, n, fps)
  for (const t of keepBodyRotations(clip.tracks)) {
    const b = rig.index.get(t.name.slice(0, -'.quaternion'.length))!
    const arr = m.quats.get(b)
    if (!arr) continue
    const interp = interpolant(t)
    for (let f = 0; f < n; f++) {
      const v = interp.evaluate(Math.min(clip.duration, f / fps))
      arr.set(v as unknown as Float32Array, f * 4)
    }
  }
  // Lift and sway from the source skeleton's own feet and hips (adult lengths), scaled.
  const node = (name: string): Object3D => {
    const o = ual.getObjectByName(name)
    if (!o) throw new Error(`ual: missing node ${name}`)
    return o
  }
  ual.updateMatrixWorld(true)
  const restWorld = (name: string): Vector3 => node(name).getWorldPosition(new Vector3())
  const contacts = ['foot_l', 'ball_l', 'foot_r', 'ball_r']
  const rest = contacts.map((c) => restWorld(c).y)
  const hipRest = restWorld('pelvis')
  const rigPos = (name: string): Vector3 => rig.worldPos[rig.index.get(name)!]
  const ratio = legLength(rigPos, 'thigh_l', 'calf_l', 'foot_l') / legLength(restWorld, 'thigh_l', 'calf_l', 'foot_l')
  const saved = new Map<Object3D, Quaternion>()
  ual.traverse((o) => saved.set(o, o.quaternion.clone()))
  const savedPelvis = node('pelvis').position.clone()
  const all = clip.tracks.filter((t) => t.name.endsWith('.quaternion') || t.name === 'pelvis.position')
  const interps = all.map((t) => ({ t, i: interpolant(t), o: node(t.name.split('.')[0]) }))
  const p = new Vector3()
  for (let f = 0; f < n; f++) {
    const time = Math.min(clip.duration, f / fps)
    for (const { t, i, o } of interps) {
      const v = i.evaluate(time) as unknown as number[]
      if (t.name.endsWith('.quaternion')) o.quaternion.fromArray(v)
      else o.position.fromArray(v)
    }
    ual.updateMatrixWorld(true)
    m.lift[f] = Math.max(0, Math.min(...contacts.map((c, k) => node(c).getWorldPosition(p).y - rest[k]))) * ratio
    node('pelvis').getWorldPosition(p).sub(hipRest)
    m.sway[f * 2] = p.x * ratio
    m.sway[f * 2 + 1] = p.z * ratio
  }
  ual.traverse((o) => o.quaternion.copy(saved.get(o)!))
  node('pelvis').position.copy(savedPelvis)
  return m
}
