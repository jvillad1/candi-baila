import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BufferAttribute, BufferGeometry, Matrix4, SkinnedMesh, Vector3, type Object3D } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { rebind, smoothNormals } from './doll-body'

const GLB = fileURLToPath(new URL('../../public/modelos/muneca.glb', import.meta.url))

interface GltfJson {
  nodes: Array<{ name?: string }>
  skins: Array<{ joints: number[] }>
  images?: Array<{ uri?: string; bufferView?: number }>
  textures?: unknown[]
  materials?: Array<{ pbrMetallicRoughness?: { baseColorTexture?: unknown } }>
  animations?: unknown[]
}

function readGlb(): { json: GltfJson; bin: Uint8Array } {
  const buf = readFileSync(GLB)
  expect(buf.readUInt32LE(0)).toBe(0x46546c67) // 'glTF'
  const jsonLen = buf.readUInt32LE(12)
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as GltfJson
  const binLen = buf.readUInt32LE(20 + jsonLen)
  const bin = new Uint8Array(buf.subarray(28 + jsonLen, 28 + jsonLen + binLen))
  return { json, bin }
}

/** Same GLB without its (eye) texture, which needs a browser to decode. */
function glbWithoutImages(): ArrayBuffer {
  const { json, bin } = readGlb()
  delete json.images
  delete json.textures
  for (const m of json.materials ?? []) delete m.pbrMetallicRoughness?.baseColorTexture
  const enc = new TextEncoder().encode(JSON.stringify(json))
  const jsonChunk = new Uint8Array(Math.ceil(enc.length / 4) * 4).fill(0x20)
  jsonChunk.set(enc)
  const total = 12 + 8 + jsonChunk.length + 8 + bin.length
  const out = new ArrayBuffer(total)
  const dv = new DataView(out)
  dv.setUint32(0, 0x46546c67, true)
  dv.setUint32(4, 2, true)
  dv.setUint32(8, total, true)
  dv.setUint32(12, jsonChunk.length, true)
  dv.setUint32(16, 0x4e4f534a, true)
  new Uint8Array(out, 20).set(jsonChunk)
  dv.setUint32(20 + jsonChunk.length, bin.length, true)
  dv.setUint32(24 + jsonChunk.length, 0x004e4942, true)
  new Uint8Array(out, 28 + jsonChunk.length).set(bin)
  return out
}

async function loadModel(): Promise<{ model: Object3D; meshes: SkinnedMesh[] }> {
  const gltf = await new GLTFLoader().parseAsync(glbWithoutImages(), '')
  const meshes: SkinnedMesh[] = []
  gltf.scene.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh)
  })
  return { model: gltf.scene, meshes }
}

// Task 6 plays the UAL clips on this skeleton by bone name.
const REQUIRED = [
  'root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
  'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'foot_l', 'foot_r',
  'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r',
]

describe('muneca.glb', () => {
  it('keeps the 65 UAL-compatible joints', () => {
    const { json } = readGlb()
    expect(json.skins).toHaveLength(1)
    const names = json.skins[0].joints.map((j) => json.nodes[j].name)
    expect(names).toHaveLength(65)
    expect(new Set(names).size).toBe(65)
    for (const n of REQUIRED) expect(names).toContain(n)
  })

  it('is self-contained and has no animations', () => {
    const { json } = readGlb()
    for (const img of json.images ?? []) expect(img.uri).toBeUndefined()
    expect(json.animations ?? []).toHaveLength(0)
  })
})

describe('rebind', () => {
  let before: { model: Object3D; meshes: SkinnedMesh[] }
  let after: { model: Object3D; meshes: SkinnedMesh[] }
  const bone = (m: SkinnedMesh[], name: string) => m[0].skeleton.getBoneByName(name)!

  beforeAll(async () => {
    before = await loadModel()
    after = await loadModel()
    rebind(after.model, after.meshes)
  })

  it('leaves every bone rigid (scale 1), so clips that only rotate keep the proportions', () => {
    for (const b of after.meshes[0].skeleton.bones) {
      expect(b.scale.x).toBeCloseTo(1, 4)
      expect(b.scale.y).toBeCloseTo(1, 4)
      expect(b.scale.z).toBeCloseTo(1, 4)
    }
  })

  it('binds the new rest pose (bone world × inverse = identity)', () => {
    const id = new Matrix4()
    const m = new Matrix4()
    for (const mesh of after.meshes) {
      mesh.skeleton.bones.forEach((b, i) => {
        m.multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[i])
        m.elements.forEach((e, k) => expect(e).toBeCloseTo(id.elements[k], 4))
      })
    }
  })

  it('shortens the legs by 0.85 and keeps the feet on the floor', () => {
    for (const name of ['calf_l', 'foot_l']) {
      const ratio = bone(after.meshes, name).position.length() / bone(before.meshes, name).position.length()
      expect(ratio).toBeCloseTo(0.85, 3)
    }
    const minY = (m: SkinnedMesh[]) => {
      const body = m.find((x) => x.name === 'Superhero_Female')!
      body.geometry.computeBoundingBox()
      return body.geometry.boundingBox!.min.y
    }
    expect(Math.abs(minY(after.meshes) - minY(before.meshes))).toBeLessThan(0.01)
  })

  it('makes the head 1.45 times bigger', () => {
    const height = (m: SkinnedMesh[]) => {
      const eyes = m.find((x) => x.name === 'Eyes')!
      eyes.geometry.computeBoundingBox()
      return eyes.geometry.boundingBox!.getSize(new Vector3()).x
    }
    expect(height(after.meshes) / height(before.meshes)).toBeCloseTo(1.45, 2)
  })
})

describe('smoothNormals', () => {
  it('gives split vertices at the same position the same normal', () => {
    // Two triangles folded along the x axis; the shared edge is duplicated (a UV seam).
    const g = new BufferGeometry()
    const p = [0, 0, 0, 1, 0, 0, 0, 1, 0, /* seam copies */ 0, 0, 0, 1, 0, 0, 0, 0, 1]
    g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(18), 3))
    g.setIndex([0, 1, 2, 3, 5, 4])
    smoothNormals(g)
    const n = (i: number) => new Vector3().fromBufferAttribute(g.attributes.normal as BufferAttribute, i)
    expect(n(0).distanceTo(n(3))).toBeLessThan(1e-6)
    expect(n(1).distanceTo(n(4))).toBeLessThan(1e-6)
    expect(n(0).length()).toBeCloseTo(1, 6)
    // the seam normal sits between the two faces (+z and +y)
    expect(n(0).y).toBeGreaterThan(0.5)
    expect(n(0).z).toBeGreaterThan(0.5)
  })
})
