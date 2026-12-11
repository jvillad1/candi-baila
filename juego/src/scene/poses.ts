// Hand-keyed dances: poses described in plain angles, keyed on beats, turned into Motions.
// Angles are in degrees, seen from the doll: +x is her left, +y up, +z her front.
import { Quaternion, Vector3 } from 'three'
import { applyWorldDeltas, restMotion, type Motion, type RigInfo } from './motion'

export interface Pose {
  /** whole-body turn about the vertical (left +) */
  turn?: number
  /** hips: [lean forward, roll (left hip up +), yaw] */
  hips?: [number, number, number]
  /** spine on top of the hips: [bend forward, side (towards her left +), twist] */
  spine?: [number, number, number]
  /** head on top of the chest: [nod down, tilt, turn] */
  head?: [number, number, number]
  /** arm direction in the chest frame, mirrored for the right arm (+x = outwards) */
  armL?: [number, number, number]
  armR?: [number, number, number]
  /** elbow bend */
  elbowL?: number
  elbowR?: number
  /** forearm twist about its own axis (palm up +) */
  palmL?: number
  palmR?: number
  /** leg: [thigh lift forward, out to the side, knee bend, toes pointing down] */
  legL?: [number, number, number, number]
  legR?: [number, number, number, number]
  /** hips above the planted pose, model units (a jump) */
  lift?: number
  /** hip offset [x, z], model units */
  sway?: [number, number]
}

export interface Key {
  beat: number
  pose: Pose
}

export interface KeyedDance {
  beats: number
  loop: boolean
  keys: Key[]
}

/** Seconds per beat the keyed clips are authored at (the Dancer rescales them to the music). */
export const KEY_BEAT = 0.5
const FPS = 30

const REST: Required<Pose> = {
  turn: 0,
  hips: [0, 0, 0],
  spine: [0, 0, 0],
  head: [0, 0, 0],
  armL: [0.3, -1, 0.05],
  armR: [0.3, -1, 0.05],
  elbowL: 15,
  elbowR: 15,
  palmL: 0,
  palmR: 0,
  legL: [0, 3, 0, 0],
  legR: [0, 3, 0, 0],
  lift: 0,
  sway: [0, 0],
}

type Flat = number[]
const FIELDS = Object.keys(REST) as (keyof Pose)[]

function flatten(p: Pose): Flat {
  const out: number[] = []
  for (const k of FIELDS) {
    const v = (p[k] ?? REST[k]) as number | number[]
    if (Array.isArray(v)) out.push(...v)
    else out.push(v)
  }
  return out
}

function unflatten(a: Flat): Required<Pose> {
  const out: Record<string, unknown> = {}
  let i = 0
  for (const k of FIELDS) {
    const r = REST[k]
    if (Array.isArray(r)) {
      out[k] = a.slice(i, i + r.length)
      i += r.length
    } else out[k] = a[i++]
  }
  return out as unknown as Required<Pose>
}

/** Catmull-Rom through the keys at time `beat` (cyclic when `loop`). */
export function poseAt(d: KeyedDance, beat: number): Required<Pose> {
  const keys = d.keys
  const flat = keys.map((k) => flatten(k.pose))
  const n = keys.length
  if (n === 1) return unflatten(flat[0])
  // Find the segment [i, i+1] containing beat (with wrap-around for loops).
  let b = beat
  if (d.loop) b = ((b % d.beats) + d.beats) % d.beats
  let i = n - 1
  for (let k = 0; k < n; k++) if (keys[k].beat <= b) i = k
  const t0 = keys[i].beat
  const lastBack = !d.loop && i === n - 1
  if (lastBack || (!d.loop && b < keys[0].beat)) return unflatten(flat[lastBack ? n - 1 : 0])
  const next = (k: number): number => (d.loop ? (k + 1) % n : Math.min(n - 1, k + 1))
  const prev = (k: number): number => (d.loop ? (k - 1 + n) % n : Math.max(0, k - 1))
  const j = next(i)
  let t1 = keys[j].beat
  if (t1 <= t0) t1 += d.beats
  let bb = b
  if (bb < t0) bb += d.beats
  const t = (bb - t0) / (t1 - t0)
  const p0 = flat[prev(i)]
  const p1 = flat[i]
  const p2 = flat[j]
  const p3 = flat[next(j)]
  const t2 = t * t
  const t3 = t2 * t
  return unflatten(
    p1.map(
      (_, k) =>
        0.5 *
        (2 * p1[k] +
          (-p0[k] + p2[k]) * t +
          (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
          (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3),
    ),
  )
}

const DEG = Math.PI / 180
const X = new Vector3(1, 0, 0)
const Yax = new Vector3(0, 1, 0)
const Z = new Vector3(0, 0, 1)
const rot = (axis: Vector3, deg: number): Quaternion => new Quaternion().setFromAxisAngle(axis, deg * DEG)
/** Intrinsic rotation [x, z, y]: a bend forward, a side bend, then a twist. */
const bendSideTwist = (a: [number, number, number]): Quaternion =>
  rot(Yax, a[2]).multiply(rot(Z, -a[1])).multiply(rot(X, a[0]))

/** World-space rotations (relative to the rest T-pose) of each bone for one pose. */
export function poseDeltas(p: Required<Pose>): Map<string, Quaternion> {
  const d = new Map<string, Quaternion>()
  const turn = rot(Yax, p.turn)
  const hips = turn.clone().multiply(bendSideTwist([p.hips[0], -p.hips[1], p.hips[2]]))
  d.set('pelvis', hips)
  const spine = bendSideTwist(p.spine)
  const id = new Quaternion()
  ;['spine_01', 'spine_02', 'spine_03'].forEach((b, i) => d.set(b, hips.clone().multiply(id.clone().slerp(spine, (i + 1) / 3))))
  const chest = d.get('spine_03')!
  const head = bendSideTwist([p.head[0], -p.head[1], p.head[2]])
  d.set('neck_01', chest.clone().multiply(id.clone().slerp(head, 0.4)))
  d.set('Head', chest.clone().multiply(head))
  for (const side of ['l', 'r'] as const) {
    const s = side === 'l' ? 1 : -1
    const a = side === 'l' ? p.armL : p.armR
    const dir = new Vector3(a[0] * s, a[1], a[2]).normalize()
    const upper = chest.clone().multiply(new Quaternion().setFromUnitVectors(new Vector3(s, 0, 0), dir))
    // The elbow bends towards the T-pose front; the palm turns about the forearm.
    const bend = rot(Yax, -s * (side === 'l' ? p.elbowL : p.elbowR))
    const lower = upper.clone().multiply(bend).multiply(rot(X, -s * (side === 'l' ? p.palmL : p.palmR)))
    d.set(`clavicle_${side}`, chest.clone())
    d.set(`upperarm_${side}`, upper)
    d.set(`lowerarm_${side}`, lower)
    d.set(`hand_${side}`, lower.clone())
    const [lift, out, knee, toe] = side === 'l' ? p.legL : p.legR
    const base = turn.clone().multiply(rot(Yax, p.hips[2] * 0.5))
    const spread = base.clone().multiply(rot(Z, s * out))
    d.set(`thigh_${side}`, spread.clone().multiply(rot(X, -lift)))
    d.set(`calf_${side}`, spread.clone().multiply(rot(X, -(lift - knee))))
    d.set(`foot_${side}`, base.clone().multiply(rot(X, toe)))
    d.set(`ball_${side}`, base.clone())
  }
  return d
}

/** Samples a keyed dance into a Motion for the rig. */
export function keyedMotion(rig: RigInfo, dance: KeyedDance): Motion {
  const frames = Math.round((dance.beats * KEY_BEAT * FPS)) + 1
  const m = restMotion(rig, frames, FPS)
  const perFrame: Map<string, Quaternion>[] = []
  for (let f = 0; f < frames; f++) {
    const beat = (f / (frames - 1)) * dance.beats
    const p = poseAt(dance, dance.loop ? beat % dance.beats : beat)
    perFrame.push(poseDeltas(p))
    m.lift[f] = p.lift
    m.sway[f * 2] = p.sway[0]
    m.sway[f * 2 + 1] = p.sway[1]
  }
  applyWorldDeltas(rig, m, (f, bone) => perFrame[f].get(bone) ?? null)
  return m
}

// ---------------------------------------------------------------------------------------
// The hand-keyed dances (beats from the start of the bar).

type V3 = [number, number, number]
type Leg = [number, number, number, number]
const legs = (l: Leg, r: Leg = l): Pose => ({ legL: l, legR: r })
const arms = (l: V3, r: V3 = l, elbowL = 15, elbowR = elbowL): Pose => ({ armL: l, armR: r, elbowL, elbowR })
const STAND: Leg = [0, 4, 4, 0]
const UP_V: V3 = [0.55, 1, 0.1]

/** Every key of `keys` repeated `times` times, `every` beats apart. */
function repeat(keys: Key[], every: number, times: number): Key[] {
  const out: Key[] = []
  for (let i = 0; i < times; i++) for (const k of keys) out.push({ beat: k.beat + i * every, pose: k.pose })
  return out
}

/** One jump lasting two beats: lands (crouched) on the beat. */
const JUMP: Key[] = [
  { beat: 0, pose: { ...legs([35, 4, 70, 0]), ...arms([0.3, -1, -0.5], undefined, 20), spine: [20, 0, 0] } },
  { beat: 0.55, pose: { ...legs([4, 4, 8, 10]), ...arms([0.4, 0.3, 0.9]), spine: [0, 0, 0] } },
  { beat: 0.85, pose: { ...legs([0, 5, 0, 40]), ...arms(UP_V, UP_V, 10), lift: 0.08, head: [-8, 0, 0] } },
  { beat: 1.15, pose: { ...legs([30, 8, 55, 30]), ...arms([0.75, 1, 0.1], undefined, 10), lift: 0.26, head: [-12, 0, 0] } },
  { beat: 1.5, pose: { ...legs([6, 5, 12, 25]), ...arms([0.8, 0.5, 0.25], undefined, 25), lift: 0.09 } },
  { beat: 1.78, pose: { ...legs([12, 4, 25, 0]), ...arms([0.6, -0.5, 0.2], undefined, 15), lift: 0 } },
]

const salto: KeyedDance = { beats: 4, loop: true, keys: repeat(JUMP, 2, 2) }

/** Claps land on every beat; the body bounces and sways a little. */
const CLAP: V3 = [0.3, -0.15, 1]
const OPEN: V3 = [0.75, -0.25, 0.75]
const palmas: KeyedDance = {
  beats: 4,
  loop: true,
  keys: repeat(
    [
      { beat: 0, pose: { ...arms(CLAP, CLAP, 40), palmL: 85, palmR: 85, ...legs([4, 4, 18, 0]), hips: [0, 3, 0], head: [5, 4, 0], sway: [0.02, 0] } },
      { beat: 0.5, pose: { ...arms(OPEN, OPEN, 70), palmL: 85, palmR: 85, ...legs(STAND), head: [-4, 0, 0] } },
      { beat: 1, pose: { ...arms(CLAP, CLAP, 40), palmL: 85, palmR: 85, ...legs([4, 4, 18, 0]), hips: [0, -3, 0], head: [5, -4, 0], sway: [-0.02, 0] } },
      { beat: 1.5, pose: { ...arms(OPEN, OPEN, 70), palmL: 85, palmR: 85, ...legs(STAND), head: [-4, 0, 0] } },
    ],
    2,
    2,
  ),
}

/** Knee up, then a stamp on every beat, alternating feet; fists swing. */
const KNEE: Leg = [70, 6, 95, 10]
const BENT: Leg = [6, 5, 16, 0]
const zapateo: KeyedDance = {
  beats: 4,
  loop: true,
  keys: repeat(
    [
      { beat: 0, pose: { ...legs(BENT, BENT), ...arms([0.5, -0.6, 0.5], [0.5, -0.8, -0.3], 90, 70), spine: [8, 0, 0], head: [6, 0, 0] } },
      { beat: 0.55, pose: { ...legs(STAND, KNEE), ...arms([0.5, -0.8, -0.3], [0.5, -0.6, 0.5], 70, 90), spine: [2, -4, 0], hips: [0, -4, 0] } },
      { beat: 1, pose: { ...legs(BENT, BENT), ...arms([0.5, -0.8, -0.3], [0.5, -0.6, 0.5], 70, 90), spine: [8, 0, 0], head: [6, 0, 0] } },
      { beat: 1.55, pose: { ...legs(KNEE, STAND), ...arms([0.5, -0.6, 0.5], [0.5, -0.8, -0.3], 90, 70), spine: [2, 4, 0], hips: [0, 4, 0] } },
    ],
    2,
    2,
  ),
}

/** Hands up high, swaying side to side with a bounce. */
const manos: KeyedDance = {
  beats: 4,
  loop: true,
  keys: repeat(
    [
      { beat: 0, pose: { ...arms([0.95, 1, 0.1], [0.15, 1, 0.1], 8), palmL: 70, palmR: 70, spine: [0, 9, 0], hips: [0, -5, 0], ...legs(BENT), sway: [-0.035, 0], head: [0, 8, 0] } },
      { beat: 0.5, pose: { ...arms(UP_V, UP_V, 8), palmL: 70, palmR: 70, ...legs(STAND), lift: 0.02 } },
      { beat: 1, pose: { ...arms([0.15, 1, 0.1], [0.95, 1, 0.1], 8), palmL: 70, palmR: 70, spine: [0, -9, 0], hips: [0, 5, 0], ...legs(BENT), sway: [0.035, 0], head: [0, -8, 0] } },
      { beat: 1.5, pose: { ...arms(UP_V, UP_V, 8), palmL: 70, palmR: 70, ...legs(STAND), lift: 0.02 } },
    ],
    2,
    2,
  ),
}

/** Down into a deep squat by the middle of the bar, and back up. */
const abajo: KeyedDance = {
  beats: 4,
  loop: true,
  keys: [
    { beat: 0, pose: { ...legs(STAND), ...arms([0.4, -1, 0.1], undefined, 20) } },
    { beat: 1, pose: { ...legs([35, 12, 60, 0]), ...arms([0.5, -0.4, 0.9], undefined, 25), spine: [12, 0, 0] } },
    { beat: 2, pose: { ...legs([65, 22, 105, 0]), ...arms([0.45, 0.15, 1], undefined, 15), spine: [25, 0, 0], head: [-20, 0, 0] } },
    { beat: 3, pose: { ...legs([35, 12, 60, 0]), ...arms([0.5, -0.4, 0.9], undefined, 25), spine: [12, 0, 0] } },
  ],
}

/** A bow, then jumps with the arms up; ends with the arms up. */
const party: KeyedDance = {
  beats: 8,
  loop: false,
  keys: [
    { beat: 0, pose: { ...legs(STAND), ...arms([0.4, -1, 0.1], undefined, 15) } },
    { beat: 1.1, pose: { ...legs([20, 4, 30, 0]), ...arms([0.8, -0.8, 0.1], undefined, 10), spine: [45, 0, 0], head: [25, 0, 0] } },
    { beat: 1.7, pose: { ...legs([20, 4, 30, 0]), ...arms([0.8, -0.8, 0.1], undefined, 10), spine: [45, 0, 0], head: [25, 0, 0] } },
    ...[2, 3.6, 5.2].flatMap((start) => JUMP.map((k) => ({ beat: start + k.beat * 0.8, pose: k.pose }))),
    { beat: 6.8, pose: JUMP[0].pose },
    { beat: 7.2, pose: { ...legs(BENT), ...arms(UP_V, UP_V, 8), palmL: 70, palmR: 70 } },
    { beat: 8, pose: { ...legs(STAND), ...arms(UP_V, UP_V, 8), palmL: 70, palmR: 70 } },
  ],
}

export const KEYED: Record<string, KeyedDance> = { salto, palmas, zapateo, manos, abajo, party }
