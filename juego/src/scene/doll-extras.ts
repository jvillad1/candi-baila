// Doll extras built in code: curly hair with springy locks, and the flaring skirt.
import {
  BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SkinnedMesh,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
} from 'three'
import { clamp, dominantBone, type Rig } from './doll-body'
import type { Spring } from './spring'

const TRIM = '#ffffff'

export interface Lock {
  pivot: Group
  sx: Spring
  sz: Spring
  lastPos: Vector3
  lastVel: Vector3
  /** position samples taken so far (velocity needs 1, acceleration 2), capped at 2 */
  samples: number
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
export function buildHair(body: SkinnedMesh, rig: Rig, space: Group, mat: Material): Lock[] {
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
    return { pivot, sx: { x: 0, v: 0 }, sz: { x: 0, v: 0 }, lastPos: new Vector3(), lastVel: new Vector3(), samples: 0 }
  })
}

export interface Skirt {
  setFlare(f: number): void
}

/** Open cone hanging from the waist, sized so it clears the hips and legs at rest. */
export function buildSkirt(body: SkinnedMesh, rig: Rig, space: Group, mat: Material): Skirt {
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

