// Test helpers: the doll GLB parsed in node (no browser).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { type Object3D, type SkinnedMesh } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { expect } from 'vitest'

const GLB = fileURLToPath(new URL('../../public/modelos/muneca.glb', import.meta.url))

export interface GltfJson {
  nodes: Array<{ name?: string }>
  skins: Array<{ joints: number[] }>
  images?: Array<{ uri?: string; bufferView?: number }>
  textures?: unknown[]
  materials?: Array<{ pbrMetallicRoughness?: { baseColorTexture?: unknown } }>
  animations?: unknown[]
}

export function readGlb(): { json: GltfJson; bin: Uint8Array } {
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

export async function loadModel(): Promise<{ model: Object3D; meshes: SkinnedMesh[] }> {
  const gltf = await new GLTFLoader().parseAsync(glbWithoutImages(), '')
  const meshes: SkinnedMesh[] = []
  gltf.scene.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh)
  })
  return { model: gltf.scene, meshes }
}
