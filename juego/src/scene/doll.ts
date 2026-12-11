import {
  AnimationMixer,
  Bone,
  DoubleSide,
  Group,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  alignedChild,
  bodyMaterial,
  childShape,
  clamp,
  eyeLevel,
  HAIR,
  rebind,
  rigidify,
  type Rig,
} from './doll-body'
import { buildHair, buildSkirt } from './doll-extras'
import { springStep, type Spring, type SpringParams } from './spring'
import { DANCE_SPOT, type Stage } from './stage'

export const DRESS_COLORS = ['#ff3d8b', '#ffd23f', '#1ec8c8', '#ff5a4d'] as const

const MODEL_URL = `${import.meta.env.BASE_URL}modelos/muneca.glb`

const DOLL_SCALE = 0.6 // whole doll; the per-bone proportions live in doll-body.ts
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
  const acc = new Vector3()
  const felt = new Vector3()
  const lockParams = locks.map(() => ({ x: { ...HAIR_SPRING, force: 0 }, z: { ...HAIR_SPRING, force: 0 } }))
  const skirtParams: SpringParams = { ...SKIRT_SPRING, target: 0 }
  const gravity = new Vector3(0, -9.8, 0)
  const lastHip = { q: new Quaternion(), y: 0, ready: false }
  const flare: Spring = { x: 0, v: 0 }

  function update(dt: number): void {
    mixer.update(dt)
    root.updateWorldMatrix(true, true)
    if (!(dt > 0)) return

    // Hair locks: each pivot feels gravity minus its own acceleration, in head space.
    headSpace.getWorldQuaternion(tmpQ).invert()
    locks.forEach((lock, i) => {
      lock.pivot.getWorldPosition(tmpV)
      // felt = gravity - acceleration; acceleration needs three position samples
      felt.copy(gravity)
      if (lock.samples > 0) {
        vel.copy(tmpV).sub(lock.lastPos).divideScalar(dt)
        if (lock.samples > 1) felt.sub(acc.copy(vel).sub(lock.lastVel).divideScalar(dt).clampLength(0, 40))
        lock.lastVel.copy(vel)
      }
      lock.lastPos.copy(tmpV)
      lock.samples = Math.min(lock.samples + 1, 2)
      felt.applyQuaternion(tmpQ)
      const p = lockParams[i]
      p.x.force = HAIR_GAIN * felt.x
      p.z.force = HAIR_GAIN * felt.z
      springStep(lock.sx, dt, p.x)
      springStep(lock.sz, dt, p.z)
      lock.sx.x = clamp(lock.sx.x, -HAIR_MAX, HAIR_MAX)
      lock.sz.x = clamp(lock.sz.x, -HAIR_MAX, HAIR_MAX)
      lock.pivot.rotation.set(-lock.sz.x, 0, lock.sx.x)
    })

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
    skirtParams.target = target
    springStep(flare, dt, skirtParams)
    skirt.setFlare(clamp(flare.x, 0, SKIRT_MAX))
  }

  return {
    root,
    skeleton: body.skeleton,
    mixer,
    setDress: (i) => {
      const c = DRESS_COLORS[i]
      if (c) dress.color.set(c)
      else console.warn(`doll: no dress ${i}`)
    },
    update,
    setBlink: (on) => eyeMeshes.forEach((m) => (m.scale.y = on ? EYE_SCALE * BLINK_SCALE : EYE_SCALE)),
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
