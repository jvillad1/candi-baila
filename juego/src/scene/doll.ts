import {
  AnimationMixer,
  Bone,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LatheGeometry,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { springStep, type Spring } from './spring'
import { DANCE_SPOT, type Stage } from './stage'

export const DRESS_COLORS = ['#ff3d8b', '#ffd23f', '#1ec8c8', '#ff5a4d'] as const
const SKIN = '#c28a5c'
const HAIR = '#3a2114'
const BOOTS = '#7a4dff'
const SOLE = '#ffd23f'
const TRIM = '#ffffff'

const MODEL_URL = `${import.meta.env.BASE_URL}modelos/muneca.glb`

// ~7-year-old proportions on the adult base body (baked into the bind pose, see rebind()).
const DOLL_SCALE = 0.6
const HEAD_SCALE = 1.45
const LIMB = 0.85
const NARROW = 0.85

interface BodyScale {
  uniform?: number
  /** along the bone (local Y in this rig) */
  length?: number
  /** the local axis closest to the body's left-right */
  lateral?: number
  depth?: number
}

const PROPORTIONS: Record<string, BodyScale> = {
  Head: { uniform: HEAD_SCALE },
  // thighs: also a bit slimmer than the adult ones
  thigh_l: { length: LIMB, lateral: 0.9, depth: 0.9 },
  thigh_r: { length: LIMB, lateral: 0.9, depth: 0.9 },
  calf_l: { length: LIMB },
  calf_r: { length: LIMB },
  upperarm_l: { length: LIMB },
  upperarm_r: { length: LIMB },
  lowerarm_l: { length: LIMB },
  lowerarm_r: { length: LIMB },
  clavicle_l: { length: NARROW },
  clavicle_r: { length: NARROW },
  // extra (not in the brief's list): narrower hips and a shorter neck read as a child
  pelvis: { lateral: NARROW },
  neck_01: { length: 0.75 },
  foot_l: { length: LIMB },
  foot_r: { length: LIMB },
  spine_02: { lateral: NARROW },
  spine_03: { lateral: NARROW },
}

const HAIR_SPRING = { k: 150, damping: 11 }
const HAIR_GAIN = 12 // rad/s² of swing per m/s² of felt acceleration
const HAIR_MAX = 0.9 // rad
const SKIRT_SPRING = { k: 90, damping: 9 }
const SKIRT_SPIN = 0.06 // flare per rad/s of hip rotation
const SKIRT_BOUNCE = 0.25 // flare per m/s of hip vertical speed
const SKIRT_MAX = 0.9
const BLINK_SCALE = 0.1
const EYE_SCALE = 1.25 // a little bigger than the adult eyes
const ARMS_DOWN = 1.25 // rad, from the T-pose to a relaxed stance

export interface Doll {
  root: Object3D
  skeleton: Skeleton
  mixer: AnimationMixer
  setDress(i: 0 | 1 | 2 | 3): void
  update(dt: number): void
  setBlink(on: boolean): void
}

export async function loadDoll(stage: Stage): Promise<Doll> {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const model = gltf.scene
  const meshes: SkinnedMesh[] = []
  model.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh)
  })
  const body = meshes.find((m) => m.name === 'Superhero_Female')
  const eyes = meshes.find((m) => m.name === 'Eyes')
  const brows = meshes.find((m) => m.name === 'Eyebrows')
  if (!body || !eyes || !brows) throw new Error('doll: unexpected model contents')

  const rig = rebind(model, meshes)
  const bone = (name: string): Bone => {
    const b = body.skeleton.getBoneByName(name)
    if (!b) throw new Error(`doll: missing bone ${name}`)
    return b
  }

  // Materials: flat colours instead of the source textures.
  const dress = new MeshStandardMaterial({ color: DRESS_COLORS[0], roughness: 0.6, side: DoubleSide })
  const hair = new MeshStandardMaterial({ color: HAIR, roughness: 0.85 })
  const eyeY = eyeLevel(eyes)
  childShape(body, rig, eyeY)
  body.material = bodyMaterial(body, rig, dress, eyeY)

  // Head-aligned space: child of the head bone, axes = model axes in the rest pose.
  const head = bone('Head')
  const headSpace = alignedChild(head, rig)
  const eyeMeshes = rigidify(eyes, rig, headSpace, true)
  eyeMeshes.forEach((m) => m.scale.setScalar(EYE_SCALE))
  rigidify(brows, rig, headSpace, false).forEach((m) => {
    m.material = hair
    m.scale.y = 0.6 // softer, thinner brows
  })
  const locks = buildHair(body, rig, headSpace, hair)

  const pelvis = bone('pelvis')
  const skirt = buildSkirt(body, rig, alignedChild(pelvis, rig), dress)

  armsDown(rig)

  for (const m of meshes) {
    if (m.parent) {
      m.castShadow = m.receiveShadow = true
      m.frustumCulled = false
    }
  }

  const root = new Group()
  root.name = 'doll'
  root.add(model)
  root.scale.setScalar(DOLL_SCALE)
  root.position.copy(DANCE_SPOT)
  stage.scene.add(root)

  const mixer = new AnimationMixer(model)

  // Per-frame dynamics state.
  const tmpQ = new Quaternion()
  const tmpV = new Vector3()
  const vel = new Vector3()
  const felt = new Vector3()
  const gravity = new Vector3(0, -9.8, 0)
  const lastHip = { q: new Quaternion(), y: 0, ready: false }
  const flare: Spring = { x: 0, v: 0 }

  function update(dt: number): void {
    mixer.update(dt)
    root.updateWorldMatrix(true, true)
    if (!(dt > 0)) return

    // Hair locks: each pivot feels gravity minus its own acceleration, in head space.
    headSpace.getWorldQuaternion(tmpQ).invert()
    for (const lock of locks) {
      lock.pivot.getWorldPosition(tmpV)
      vel.copy(tmpV).sub(lock.lastPos).divideScalar(dt)
      // felt = gravity - acceleration (zero acceleration on the first frame)
      felt.copy(gravity)
      if (lock.ready) felt.sub(lock.lastVel.sub(vel).negate().divideScalar(dt).clampLength(0, 40))
      felt.applyQuaternion(tmpQ)
      lock.lastPos.copy(tmpV)
      lock.lastVel.copy(vel)
      lock.ready = true
      springStep(lock.sx, dt, { ...HAIR_SPRING, force: HAIR_GAIN * felt.x })
      springStep(lock.sz, dt, { ...HAIR_SPRING, force: HAIR_GAIN * felt.z })
      lock.sx.x = clamp(lock.sx.x, -HAIR_MAX, HAIR_MAX)
      lock.sz.x = clamp(lock.sz.x, -HAIR_MAX, HAIR_MAX)
      lock.pivot.rotation.set(-lock.sz.x, 0, lock.sx.x)
    }

    // Skirt flare: driven by how fast the hips turn and bob.
    pelvis.getWorldQuaternion(tmpQ)
    pelvis.getWorldPosition(tmpV)
    let target = 0
    if (lastHip.ready) {
      const spin = (2 * Math.acos(Math.min(1, Math.abs(lastHip.q.dot(tmpQ))))) / dt
      const bob = Math.abs(tmpV.y - lastHip.y) / dt
      target = Math.min(SKIRT_MAX, SKIRT_SPIN * spin + SKIRT_BOUNCE * bob)
    }
    lastHip.q.copy(tmpQ)
    lastHip.y = tmpV.y
    lastHip.ready = true
    springStep(flare, dt, { ...SKIRT_SPRING, target })
    skirt.setFlare(clamp(flare.x, 0, SKIRT_MAX))
  }

  return {
    root,
    skeleton: body.skeleton,
    mixer,
    setDress: (i) => void dress.color.set(DRESS_COLORS[i]),
    update,
    setBlink: (on) => eyeMeshes.forEach((m) => (m.scale.y = on ? EYE_SCALE * BLINK_SCALE : EYE_SCALE)),
  }
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

/** Rest pose of the rebound rig, in model space (bones are rigid after rebind). */
interface Rig {
  model: Object3D
  pos: Map<Bone, Vector3>
  rot: Map<Bone, Quaternion>
  byName: Map<string, Bone>
}

function boneScale(q: Quaternion, s: BodyScale | undefined): Vector3 {
  if (!s) return new Vector3(1, 1, 1)
  if (s.uniform) return new Vector3().setScalar(s.uniform)
  const ax = new Vector3(1, 0, 0).applyQuaternion(q)
  const az = new Vector3(0, 0, 1).applyQuaternion(q)
  const xLateral = Math.abs(ax.x) >= Math.abs(az.x)
  const lat = s.lateral ?? 1
  const dep = s.depth ?? 1
  return new Vector3(xLateral ? lat : dep, s.length ?? 1, xLateral ? dep : lat)
}

/**
 * Bake the child proportions into the bind pose: each bone scales its own vertices
 * (and its children's offsets) in its local frame, then the bones become rigid again.
 * Animations then only rotate bones, so the proportions survive any clip (and the
 * UAL clips' scale tracks of 1 do no harm). Feet are kept on the floor.
 */
function rebind(model: Object3D, meshes: SkinnedMesh[]): Rig {
  model.updateMatrixWorld(true)
  const bones = meshes[0].skeleton.bones
  const isBone = (o: Object3D | null): o is Bone => !!o && bones.includes(o as Bone)
  const oldPos = new Map<Bone, Vector3>()
  const rot = new Map<Bone, Quaternion>()
  const scale = new Map<Bone, Vector3>()
  for (const b of bones) {
    const p = new Vector3()
    const q = new Quaternion()
    b.matrixWorld.decompose(p, q, new Vector3())
    oldPos.set(b, p)
    rot.set(b, q)
    scale.set(b, boneScale(q, PROPORTIONS[b.name]))
  }

  const pos = new Map<Bone, Vector3>()
  const place = (b: Bone): void => {
    const parent = b.parent
    if (!isBone(parent)) pos.set(b, oldPos.get(b)!.clone())
    else {
      const pq = rot.get(parent)!
      const off = oldPos.get(b)!.clone().sub(oldPos.get(parent)!)
      off.applyQuaternion(pq.clone().invert()).multiply(scale.get(parent)!).applyQuaternion(pq)
      pos.set(b, pos.get(parent)!.clone().add(off))
    }
    b.children.forEach((c) => isBone(c) && place(c))
  }
  bones.filter((b) => !isBone(b.parent)).forEach(place)

  // Shorter legs lift the feet: lower every bone under the root so they touch the floor.
  const ball = bones.find((b) => b.name === 'ball_l')!
  const drop = pos.get(ball)!.y - oldPos.get(ball)!.y
  for (const b of bones) if (isBone(b.parent)) pos.get(b)!.y -= drop

  const world = new Map<Bone, Matrix4>()
  for (const b of bones) world.set(b, new Matrix4().compose(pos.get(b)!, rot.get(b)!, new Vector3(1, 1, 1)))

  // Deform every skinned mesh into the new rest shape.
  const v = new Vector3()
  const n = new Vector3()
  const t = new Vector3()
  const sumV = new Vector3()
  const sumN = new Vector3()
  for (const mesh of meshes) {
    const sk = mesh.skeleton
    const A = sk.bones.map((b, i) =>
      mesh.bindMatrixInverse
        .clone()
        .multiply(world.get(b)!)
        .multiply(new Matrix4().makeScale(scale.get(b)!.x, scale.get(b)!.y, scale.get(b)!.z))
        .multiply(sk.boneInverses[i])
        .multiply(mesh.bindMatrix),
    )
    const N = A.map((a) => new Matrix3().getNormalMatrix(a))
    const g = mesh.geometry
    const P = g.attributes.position as BufferAttribute
    const Nr = g.attributes.normal as BufferAttribute
    const si = g.attributes.skinIndex as BufferAttribute
    const sw = g.attributes.skinWeight as BufferAttribute
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i)
      n.fromBufferAttribute(Nr, i)
      sumV.set(0, 0, 0)
      sumN.set(0, 0, 0)
      let total = 0
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k)
        if (w <= 0) continue
        const j = si.getComponent(i, k)
        sumV.addScaledVector(t.copy(v).applyMatrix4(A[j]), w)
        sumN.addScaledVector(t.copy(n).applyMatrix3(N[j]), w)
        total += w
      }
      if (total > 0) P.setXYZ(i, sumV.x / total, sumV.y / total, sumV.z / total)
      sumN.normalize()
      Nr.setXYZ(i, sumN.x, sumN.y, sumN.z)
    }
    P.needsUpdate = Nr.needsUpdate = true
  }

  // Rigid bones at the new rest pose, and matching inverse bind matrices.
  const local = new Matrix4()
  const walk = (b: Bone): void => {
    const parentWorld = isBone(b.parent) ? world.get(b.parent)! : b.parent!.matrixWorld
    local.copy(parentWorld).invert().multiply(world.get(b)!)
    local.decompose(b.position, b.quaternion, b.scale)
    b.children.forEach((c) => isBone(c) && walk(c))
  }
  bones.filter((b) => !isBone(b.parent)).forEach(walk)
  model.updateMatrixWorld(true)
  for (const mesh of meshes) {
    mesh.skeleton.bones.forEach((b, i) => mesh.skeleton.boneInverses[i].copy(world.get(b)!).invert())
    mesh.geometry.computeBoundingSphere()
  }
  return { model, pos, rot, byName: new Map(bones.map((b) => [b.name, b])) }
}

function dominantBone(g: BufferGeometry, i: number): number {
  const si = g.attributes.skinIndex as BufferAttribute
  const sw = g.attributes.skinWeight as BufferAttribute
  let best = 0
  let bw = -1
  for (let k = 0; k < 4; k++) {
    const w = sw.getComponent(i, k)
    if (w > bw) {
      bw = w
      best = si.getComponent(i, k)
    }
  }
  return best
}

/** Bind-space height of the eyes' centre. */
function eyeLevel(eyes: SkinnedMesh): number {
  eyes.geometry.computeBoundingBox()
  const b = eyes.geometry.boundingBox!
  return (b.min.y + b.max.y) / 2
}

/** Bind-space position of a bone (bones are rigid after rebind). */
function boneAt(rig: Rig, name: string): Vector3 {
  return rig.pos.get(rig.byName.get(name)!)!
}

/** Sum of the skin weights a vertex gives to bone index `idx`. */
function weightOf(g: BufferGeometry, i: number, idx: number): number {
  const si = g.attributes.skinIndex as BufferAttribute
  const sw = g.attributes.skinWeight as BufferAttribute
  let w = 0
  for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === idx) w += sw.getComponent(i, k)
  return w
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Child shaping on the rebound body (bind space, model units of this base body):
 * flat chest, filled-in waist, smaller lower face and nose. Normals are rebuilt
 * across UV seams so the old curves don't linger in the shading.
 */
function childShape(body: SkinnedMesh, rig: Rig, eyeY: number): void {
  const g = body.geometry
  const P = g.attributes.position as BufferAttribute
  const headIdx = body.skeleton.bones.findIndex((b) => b.name === 'Head')
  const waist = boneAt(rig, 'spine_02')
  const neck = boneAt(rig, 'neck_01')
  const head = boneAt(rig, 'Head')
  const chestFront = waist.z + 0.095
  const v = new Vector3()
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i)
    // Chest: the front surface becomes a smooth, rounded plane (no bust, no cleavage).
    const chest = smoothstep(waist.y - 0.02, waist.y + 0.06, v.y) * (1 - smoothstep(neck.y - 0.08, neck.y, v.y))
    const front = chestFront - 1.2 * v.x * v.x
    if (chest > 0 && v.z > front - 0.03 && Math.abs(v.x) < 0.2) v.z += chest * (front - v.z)
    // Waist: no hourglass.
    const w = Math.exp(-(((v.y - waist.y) / 0.08) ** 2))
    if (Math.abs(v.x) < 0.2 && v.y < neck.y - 0.1) v.x *= 1 + 0.18 * w
    // Face: lower face shorter (only the front of the head), smaller nose.
    const hw = weightOf(g, i, headIdx)
    if (hw > 0 && v.y < eyeY) {
      const front = smoothstep(head.z - 0.04, head.z + 0.06, v.z)
      v.y = eyeY + (v.y - eyeY) * (1 - 0.25 * hw * front)
      v.x *= 1 + 0.1 * hw * front // rounder cheeks
      const nose = (1 - smoothstep(0.012, 0.035, Math.abs(v.x))) * smoothstep(eyeY - 0.1, eyeY - 0.04, v.y)
      const tip = head.z + 0.145
      if (v.z > tip) v.z -= 0.5 * nose * hw * (v.z - tip)
    }
    P.setXYZ(i, v.x, v.y, v.z)
  }
  P.needsUpdate = true
  smoothNormals(g)
}

/** Vertex normals averaged over coincident positions (UV seams split vertices). */
function smoothNormals(g: BufferGeometry): void {
  const P = g.attributes.position as BufferAttribute
  const Nr = g.attributes.normal as BufferAttribute
  const key = (i: number) => `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`
  const keys = Array.from({ length: P.count }, (_, i) => key(i))
  const acc = new Map<string, Vector3>()
  const index = g.index!
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  for (let f = 0; f < index.count; f += 3) {
    const ia = index.getX(f)
    const ib = index.getX(f + 1)
    const ic = index.getX(f + 2)
    a.fromBufferAttribute(P, ia)
    b.fromBufferAttribute(P, ib)
    c.fromBufferAttribute(P, ic)
    const n = c.sub(b).cross(a.sub(b)) // area-weighted
    for (const i of [ia, ib, ic]) {
      const k = keys[i]
      if (!acc.has(k)) acc.set(k, new Vector3())
      acc.get(k)!.add(n)
    }
  }
  for (let i = 0; i < P.count; i++) {
    const n = acc.get(keys[i])
    if (!n) continue
    const u = n.clone().normalize()
    Nr.setXYZ(i, u.x, u.y, u.z)
  }
  Nr.needsUpdate = true
}

/**
 * Body material that paints skin / dress / boots / sole from bind-space position,
 * so the borders are clean lines whatever the mesh topology.
 */
function bodyMaterial(body: SkinnedMesh, rig: Rig, dress: MeshStandardMaterial, eyeY: number): MeshStandardMaterial {
  const P = body.geometry.attributes.position as BufferAttribute
  let minY = Infinity
  for (let i = 0; i < P.count; i++) minY = Math.min(minY, P.getY(i))
  const foot = boneAt(rig, 'foot_l').y
  const knee = boneAt(rig, 'calf_l').y
  const uniforms = {
    uSkin: { value: new Color(SKIN) },
    uDress: { value: dress.color },
    uBoot: { value: new Color(BOOTS) },
    uSole: { value: new Color(SOLE) },
    uSoleTop: { value: minY + 0.035 },
    uBootTop: { value: foot + 0.6 * (knee - foot) },
    uDressLow: { value: boneAt(rig, 'thigh_l').y - 0.09 },
    uNeck: { value: boneAt(rig, 'clavicle_l').y - 0.02 },
    uArmX: { value: boneAt(rig, 'upperarm_l').x + 0.07 }, // short cap sleeves
    uHair: { value: new Color(HAIR) },
    uHairTop: { value: eyeY + 0.08 },
    uNape: { value: boneAt(rig, 'Head').y + 0.03 },
    uBackZ: { value: boneAt(rig, 'Head').z - 0.02 },
  }
  const m = new MeshStandardMaterial({ roughness: 0.7 })
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;')
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBind;
uniform vec3 uSkin, uDress, uBoot, uSole, uHair;
uniform float uSoleTop, uBootTop, uDressLow, uNeck, uArmX, uHairTop, uNape, uBackZ;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec3 paint = uSkin;
float neckline = uNeck + 2.5 * vBind.x * vBind.x;
if (vBind.y < uSoleTop) paint = uSole;
else if (vBind.y < uBootTop) paint = uBoot;
else if (vBind.y > uDressLow && vBind.y < neckline && abs(vBind.x) < uArmX) paint = uDress;
else if (vBind.y > uHairTop || (vBind.y > uNape && vBind.z < uBackZ)) paint = uHair; // scalp under the curls
diffuseColor.rgb = paint;`,
      )
  }
  m.customProgramCacheKey = () => 'doll-body'
  return m
}

/** A child of `bone` whose axes match the model axes in the rest pose. */
function alignedChild(bone: Bone, rig: Rig): Group {
  const g = new Group()
  g.quaternion.copy(rig.rot.get(bone)!).invert()
  bone.add(g)
  return g
}

/**
 * Turn a head-only skinned mesh into rigid meshes under `space` (so they can be scaled,
 * e.g. to blink). With `split`, left and right halves become separate meshes pivoting
 * on their own centre.
 */
function rigidify(mesh: SkinnedMesh, rig: Rig, space: Group, split: boolean): Mesh[] {
  const head = rig.pos.get(rig.byName.get('Head')!)!
  const src = mesh.geometry
  const P = src.attributes.position as BufferAttribute
  const index = src.index!
  const sides = split ? [-1, 1] : [0]
  const out = sides.map((side) => {
    const tris: number[] = []
    for (let f = 0; f < index.count; f += 3) {
      const a = index.getX(f)
      if (side === 0 || Math.sign(P.getX(a)) === side) tris.push(a, index.getX(f + 1), index.getX(f + 2))
    }
    const used = [...new Set(tris)]
    const remap = new Map(used.map((v, i) => [v, i]))
    const g = new BufferGeometry()
    for (const name of ['position', 'normal', 'uv']) {
      const attr = src.attributes[name] as BufferAttribute | undefined
      if (!attr) continue
      const arr = new Float32Array(used.length * attr.itemSize)
      used.forEach((v, i) => {
        for (let k = 0; k < attr.itemSize; k++) arr[i * attr.itemSize + k] = attr.getComponent(v, k)
      })
      g.setAttribute(name, new BufferAttribute(arr, attr.itemSize))
    }
    g.setIndex(tris.map((v) => remap.get(v)!))
    g.translate(-head.x, -head.y, -head.z)
    g.computeBoundingBox()
    const centre = g.boundingBox!.getCenter(new Vector3())
    g.translate(-centre.x, -centre.y, -centre.z)
    const m = new Mesh(g, mesh.material)
    m.position.copy(centre)
    m.castShadow = true
    space.add(m)
    return m
  })
  mesh.removeFromParent()
  return out
}

interface Lock {
  pivot: Group
  sx: Spring
  sz: Spring
  lastPos: Vector3
  lastVel: Vector3
  ready: boolean
}

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Box of the body vertices that mostly follow `boneName`, in model space. */
function boneBox(body: SkinnedMesh, boneName: string): { min: Vector3; max: Vector3 } {
  const g = body.geometry
  const P = g.attributes.position as BufferAttribute
  const idx = body.skeleton.bones.findIndex((b) => b.name === boneName)
  const min = new Vector3(Infinity, Infinity, Infinity)
  const max = new Vector3(-Infinity, -Infinity, -Infinity)
  const v = new Vector3()
  for (let i = 0; i < P.count; i++) {
    if (dominantBone(g, i) !== idx) continue
    v.fromBufferAttribute(P, i)
    min.min(v)
    max.max(v)
  }
  return { min, max }
}

/** Curly hair: ~60 instanced spheres on the scalp plus three springy locks. */
function buildHair(body: SkinnedMesh, rig: Rig, space: Group, mat: Material): Lock[] {
  const head = rig.pos.get(rig.byName.get('Head')!)!
  const box = boneBox(body, 'Head')
  const c = box.min.clone().add(box.max).multiplyScalar(0.5).sub(head)
  const r = box.max.clone().sub(box.min).multiplyScalar(0.5)
  const curl = 0.3 * r.x
  const rand = rng(7)
  const sphere = new IcosahedronGeometry(1, 1)

  // Fibonacci points on the head ellipsoid, keeping the scalp (not the face).
  const pts: Vector3[] = []
  const N = 160
  for (let i = 0; i < N; i++) {
    const yy = 1 - (2 * (i + 0.5)) / N
    const rr = Math.sqrt(1 - yy * yy)
    const th = i * Math.PI * (3 - Math.sqrt(5))
    const d = new Vector3(rr * Math.cos(th), yy, rr * Math.sin(th))
    const front = d.z > 0.25
    const keep = front ? d.y > 0.42 : d.z > -0.2 ? d.y > -0.05 : d.y > -0.6
    if (keep) pts.push(d)
  }
  const step = Math.max(1, pts.length / 60)
  const chosen = pts.filter((_, i) => Math.floor(i % step) === 0).slice(0, 60)
  const cap = new InstancedMesh(sphere, mat, chosen.length)
  const m = new Matrix4()
  chosen.forEach((d, i) => {
    const s = curl * (0.8 + 0.45 * rand())
    const p = new Vector3(d.x * r.x, d.y * r.y, d.z * r.z).multiplyScalar(1.04 + 0.1 * rand()).add(c)
    m.compose(p, new Quaternion(), new Vector3(s, s, s))
    cap.setMatrixAt(i, m)
  })
  cap.castShadow = true
  space.add(cap)

  // Three hanging locks (left, right, back), each a short spiral of curls on a pivot.
  const anchors = [
    new Vector3(-1.0 * r.x, -0.05 * r.y, -0.3 * r.z),
    new Vector3(1.0 * r.x, -0.05 * r.y, -0.3 * r.z),
    new Vector3(0, -0.45 * r.y, -1.0 * r.z),
  ]
  return anchors.map((a) => {
    const pivot = new Group()
    pivot.position.copy(a.add(c))
    const n = 5
    const lock = new InstancedMesh(sphere, mat, n)
    for (let i = 0; i < n; i++) {
      const s = curl * (1.05 - 0.1 * i)
      const ang = i * 2.1
      const p = new Vector3(0.3 * curl * Math.cos(ang), -curl * (0.2 + 1.05 * i), 0.3 * curl * Math.sin(ang))
      m.compose(p, new Quaternion(), new Vector3(s, s, s))
      lock.setMatrixAt(i, m)
    }
    lock.castShadow = true
    pivot.add(lock)
    space.add(pivot)
    return { pivot, sx: { x: 0, v: 0 }, sz: { x: 0, v: 0 }, lastPos: new Vector3(), lastVel: new Vector3(), ready: false }
  })
}

interface Skirt {
  setFlare(f: number): void
}

/** Open cone hanging from the waist, sized so it clears the hips and legs at rest. */
function buildSkirt(body: SkinnedMesh, rig: Rig, space: Group, mat: Material): Skirt {
  const y = (name: string) => rig.pos.get(rig.byName.get(name)!)!.y
  const pelvis = rig.pos.get(rig.byName.get('pelvis')!)!
  const top = (y('spine_01') + y('spine_02')) / 2
  const hip = y('thigh_l')
  const hem = hip - 0.5 * (hip - y('calf_l'))

  // Body cross-sections between waist and hem (torso and thighs), elliptical metric.
  const g = body.geometry
  const P = g.attributes.position as BufferAttribute
  const names = body.skeleton.bones.map((b) => b.name)
  const inside: Vector3[] = []
  for (let i = 0; i < P.count; i++) {
    const vy = P.getY(i)
    if (vy > top + 0.02 || vy < hem) continue
    if (!/^(pelvis|spine_0[12]|thigh_)/.test(names[dominantBone(g, i)])) continue
    inside.push(new Vector3().fromBufferAttribute(P, i))
  }
  let zMin = Infinity
  let zMax = -Infinity
  let xMax = 0
  for (const p of inside) {
    if (p.y < top - 0.02) continue
    zMin = Math.min(zMin, p.z)
    zMax = Math.max(zMax, p.z)
    xMax = Math.max(xMax, Math.abs(p.x))
  }
  const cz = (zMin + zMax) / 2
  const zr = (zMax - zMin) / 2 / xMax
  const RINGS = 8
  const need = new Array<number>(RINGS + 1).fill(0)
  for (const p of inside) {
    const t = clamp((top - p.y) / (top - hem), 0, 1)
    const k = Math.round(t * RINGS)
    need[k] = Math.max(need[k], Math.hypot(p.x, (p.z - cz) / zr) * 1.04)
  }
  // Bell profile: the smallest hem radius that clears every cross-section.
  const bell = (t: number) => 1 - (1 - t) ** 2
  const rTop = need[0]
  let rHem = rTop * 1.5
  for (let k = 1; k <= RINGS; k++) rHem = Math.max(rHem, rTop + (need[k] * 1.04 - rTop) / bell(k / RINGS))
  const profile: Vector2[] = []
  for (let k = 0; k <= RINGS; k++) {
    const t = k / RINGS
    profile.push(new Vector2(rTop + (rHem - rTop) * bell(t), -(top - hem) * t))
  }

  const geo = new LatheGeometry(profile, 40)
  geo.scale(1, 1, zr)
  const base = (geo.attributes.position.array as Float32Array).slice()
  const len = top - hem
  const skirt = new Mesh(geo, mat)
  skirt.castShadow = skirt.receiveShadow = true

  const trimGeo = new TorusGeometry(profile[RINGS].x, 0.012, 6, 48)
  trimGeo.rotateX(Math.PI / 2)
  trimGeo.scale(1, 1, zr)
  const trim = new Mesh(trimGeo, new MeshStandardMaterial({ color: TRIM, roughness: 0.6 }))
  trim.position.y = -len
  trim.castShadow = true

  const holder = new Group()
  holder.position.set(0 - pelvis.x, top - pelvis.y, cz - pelvis.z)
  holder.add(skirt, trim)
  space.add(holder)

  let current = -1
  return {
    setFlare(f) {
      if (Math.abs(f - current) < 1e-3) return
      current = f
      const pos = geo.attributes.position as BufferAttribute
      for (let i = 0; i < pos.count; i++) {
        const t = -base[i * 3 + 1] / len
        const k = 1 + f * t * t
        pos.setXYZ(i, base[i * 3] * k, base[i * 3 + 1], base[i * 3 + 2] * k)
      }
      pos.needsUpdate = true
      geo.computeVertexNormals()
      trim.scale.set(1 + f, 1, 1 + f)
    },
  }
}

/** Relaxed stance for when no clip is playing (clips overwrite it). */
function armsDown(rig: Rig): void {
  for (const [name, sign] of [
    ['upperarm_l', -1],
    ['upperarm_r', 1],
  ] as const) {
    const b = rig.byName.get(name)!
    const parentQ = rig.rot.get(b.parent as Bone)!
    // Swing about the model's forward axis, applied in world space then made local.
    const swing = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), sign * ARMS_DOWN)
    const worldQ = swing.multiply(rig.rot.get(b)!)
    b.quaternion.copy(parentQ.clone().invert().multiply(worldQ))
  }
  rig.model.updateMatrixWorld(true)
}
