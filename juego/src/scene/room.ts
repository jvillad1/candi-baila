import {
  Box3,
  BoxGeometry,
  CanvasTexture,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Stage } from './stage'

const WALL = '#f4b76a'
const SOFA = '#ff3d8b'
const RUG = '#1ec8c8'
const WALL_Z = -2.2
const WALL_H = 3.2
const WALL_W = 10
const WIN = { x: 1.4, y0: 1.0, y1: 2.2, w: 1.3 }

const MODEL_URL = (name: string) => `${import.meta.env.BASE_URL}modelos/sala/${name}.glb`

function woodTexture(): CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  const tones = ['#c98a4f', '#b87a42', '#d29a5c', '#c0824a']
  const plank = 64
  for (let i = 0; i < 512 / plank; i++) {
    g.fillStyle = tones[i % tones.length]
    g.fillRect(0, i * plank, 512, plank)
    g.fillStyle = 'rgba(90,50,20,0.35)'
    g.fillRect(0, i * plank, 512, 2)
    // staggered plank ends
    g.fillRect((i * 173) % 512, i * plank, 2, plank)
  }
  const t = new CanvasTexture(c)
  t.wrapS = t.wrapT = RepeatWrapping
  t.repeat.set(3, 3)
  t.colorSpace = SRGBColorSpace
  return t
}

function solid(color: string, roughness = 0.9): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: new Color(color), roughness })
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, mat: MeshStandardMaterial): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), mat)
  m.position.set(x, y, z)
  m.castShadow = m.receiveShadow = true
  return m
}

/** Back wall with a window hole, glass showing sky, and a frame. */
function buildWall(): Group {
  const g = new Group()
  const wall = solid(WALL)
  const t = 0.12
  const left = -WALL_W / 2
  const wl = WIN.x - WIN.w / 2
  const wr = WIN.x + WIN.w / 2
  const hH = WIN.y1 - WIN.y0
  g.add(box(wl - left, WALL_H, t, (left + wl) / 2, WALL_H / 2, WALL_Z, wall))
  g.add(box(WALL_W / 2 - wr, WALL_H, t, (wr + WALL_W / 2) / 2, WALL_H / 2, WALL_Z, wall))
  g.add(box(WIN.w, WIN.y0, t, WIN.x, WIN.y0 / 2, WALL_Z, wall))
  g.add(box(WIN.w, WALL_H - WIN.y1, t, WIN.x, (WIN.y1 + WALL_H) / 2, WALL_Z, wall))

  const frame = solid('#fff6e6', 0.7)
  const f = 0.08
  const fz = WALL_Z + 0.02
  g.add(box(WIN.w + 2 * f, f, 0.18, WIN.x, WIN.y0 - f / 2, fz, frame))
  g.add(box(WIN.w + 2 * f, f, 0.18, WIN.x, WIN.y1 + f / 2, fz, frame))
  g.add(box(f, hH, 0.18, wl - f / 2, (WIN.y0 + WIN.y1) / 2, fz, frame))
  g.add(box(f, hH, 0.18, wr + f / 2, (WIN.y0 + WIN.y1) / 2, fz, frame))
  g.add(box(0.05, hH, 0.12, WIN.x, (WIN.y0 + WIN.y1) / 2, fz, frame))
  g.add(box(WIN.w, 0.05, 0.12, WIN.x, (WIN.y0 + WIN.y1) / 2, fz, frame))

  const sky = new Mesh(new PlaneGeometry(WIN.w + 0.4, hH + 0.4), new MeshBasicMaterial({ color: '#bfe8ff' }))
  sky.position.set(WIN.x, (WIN.y0 + WIN.y1) / 2, WALL_Z - 0.3)
  g.add(sky)
  return g
}

function buildFloor(): Mesh {
  const floor = new Mesh(
    new PlaneGeometry(WALL_W, 8),
    new MeshStandardMaterial({ map: woodTexture(), roughness: 0.85 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.set(0, 0, WALL_Z + 4)
  floor.receiveShadow = true
  return floor
}

/** Clone materials (the cache shares them) and tint those whose name is in `tints`. */
function tint(obj: Object3D, tints: Record<string, string>): void {
  obj.traverse((o) => {
    const mesh = o as Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = mesh.receiveShadow = true
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const cloned = mats.map((m) => {
      const c = m.clone() as MeshStandardMaterial
      const hex = tints[m.name]
      if (hex && c.color) c.color.set(hex)
      return c
    })
    mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]
  })
}

interface Placement {
  file: string
  /** target size; the other axes scale uniformly */
  width?: number
  height?: number
  x: number
  z: number
  y?: number
  rotY?: number
  tints?: Record<string, string>
}

async function place(loader: GLTFLoader, p: Placement): Promise<Object3D> {
  const gltf = await loader.loadAsync(MODEL_URL(p.file))
  const model = gltf.scene
  tint(model, p.tints ?? {})
  const size = new Box3().setFromObject(model).getSize(new Vector3())
  const k = p.width !== undefined ? p.width / size.x : (p.height as number) / size.y
  if (!Number.isFinite(k) || k <= 0) throw new Error(`${p.file}: empty bounding box`)
  model.scale.setScalar(k)
  // Re-measure after scaling, then center on x/z and sit on y.
  const box = new Box3().setFromObject(model)
  const c = box.getCenter(new Vector3())
  const holder = new Group()
  model.position.set(-c.x, -box.min.y, -c.z)
  holder.add(model)
  holder.position.set(p.x, p.y ?? 0, p.z)
  holder.rotation.y = p.rotY ?? 0
  return holder
}

export async function loadRoom(stage: Stage): Promise<void> {
  stage.scene.add(buildFloor(), buildWall())

  const loader = new GLTFLoader()
  const items: Placement[] = [
    { file: 'rugRound', width: 2.8, x: 0, z: 0, y: 0.005, tints: { carpet: RUG, carpetDarker: '#139a9a' } },
    { file: 'loungeSofa', width: 1.9, x: -1.6, z: -1.6, rotY: 0.25, tints: { carpet: SOFA } },
    { file: 'pottedPlant', height: 1.1, x: 2.9, z: -1.8 },
    { file: 'lampRoundFloor', height: 1.7, x: -3.0, z: -1.9 },
    { file: 'bookcaseOpenLow', width: 1.3, x: WIN.x, z: -1.95 },
  ]
  const results = await Promise.allSettled(items.map((i) => place(loader, i)))
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') stage.scene.add(r.value)
    else console.warn(`room: could not load ${items[i].file}`, r.reason)
  })

  // Radio on top of the bookcase (needs its height).
  const bookcase = results[4]
  if (bookcase.status === 'fulfilled') {
    const top = new Box3().setFromObject(bookcase.value).max.y
    try {
      stage.scene.add(await place(loader, { file: 'radio', width: 0.45, x: WIN.x, z: -1.95, y: top }))
    } catch (e) {
      console.warn('room: could not load radio', e)
    }
  }
}
