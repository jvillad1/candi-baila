import { BufferAttribute, BufferGeometry, Matrix4, Vector3, type Object3D, type SkinnedMesh } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { rebind, smoothNormals } from './doll-body'
import { loadModel, readGlb } from './test-doll'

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
