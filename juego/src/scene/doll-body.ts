// Doll body: child proportions baked into the bind pose, child shaping, paint shader,
// and head meshes made rigid. Model-space units are those of the base body (~1.77 tall).
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SkinnedMesh,
  Vector3,
} from 'three'

export const SKIN = '#c28a5c'
export const HAIR = '#3a2114'
const BOOTS = '#7a4dff'
const SOLE = '#ffd23f'

// ~7-year-old proportions on the adult base body.
const HEAD_SCALE = 1.45
const LIMB = 0.85
const NARROW = 0.85

export interface BodyScale {
  uniform?: number
  /** along the bone (local Y in this rig) */
  length?: number
  /** the local axis closest to the body's left-right */
  lateral?: number
  depth?: number
}

export const PROPORTIONS: Record<string, BodyScale> = {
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

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

/** Rest pose of the rebound rig, in model space (bones are rigid after rebind). */
export interface Rig {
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
export function rebind(model: Object3D, meshes: SkinnedMesh[], proportions: Record<string, BodyScale> = PROPORTIONS): Rig {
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
    scale.set(b, boneScale(q, proportions[b.name]))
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
  const ball = bones.find((b) => b.name === 'ball_l')
  const drop = ball ? pos.get(ball)!.y - oldPos.get(ball)!.y : 0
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

export function dominantBone(g: BufferGeometry, i: number): number {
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
export function eyeLevel(eyes: SkinnedMesh): number {
  eyes.geometry.computeBoundingBox()
  const b = eyes.geometry.boundingBox!
  return (b.min.y + b.max.y) / 2
}

/** Bind-space position of a bone (bones are rigid after rebind). */
export function boneAt(rig: Rig, name: string): Vector3 {
  return rig.pos.get(rig.byName.get(name)!)!
}

/** Sum of the skin weights a vertex gives to bone index `idx`. */
export function weightOf(g: BufferGeometry, i: number, idx: number): number {
  const si = g.attributes.skinIndex as BufferAttribute
  const sw = g.attributes.skinWeight as BufferAttribute
  let w = 0
  for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === idx) w += sw.getComponent(i, k)
  return w
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Child shaping on the rebound body (bind space, model units of this base body):
 * flat chest, filled-in waist, smaller lower face and nose. Normals are rebuilt
 * across UV seams so the old curves don't linger in the shading.
 */
export function childShape(body: SkinnedMesh, rig: Rig, eyeY: number): void {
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
export function smoothNormals(g: BufferGeometry): void {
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
export function bodyMaterial(body: SkinnedMesh, rig: Rig, dress: MeshStandardMaterial, eyeY: number): MeshStandardMaterial {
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
export function alignedChild(bone: Bone, rig: Rig): Group {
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
export function rigidify(mesh: SkinnedMesh, rig: Rig, space: Group, split: boolean): Mesh[] {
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

