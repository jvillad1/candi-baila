import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  AnimationClip,
  AnimationMixer,
  NumberKeyframeTrack,
  Object3D,
  Quaternion,
  Vector3,
  type SkinnedMesh,
} from 'three'
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { clipFor, Dancer, type Clips, type DanceClip, type Sources, type StepId } from './dances'
import type { Doll } from './doll'
import { rebind } from './doll-body'
import { BODY_BONES, contactHeights, rigFromSkeleton, SWAY_MAX } from './motion'
import { KEYED } from './poses'
import { STEPS } from './steps'
import { loadModel } from './test-doll'

const file = (f: string) => fileURLToPath(new URL(`../../public/bailes/${f}`, import.meta.url))

async function nodeSources(): Promise<Sources> {
  const { model, meshes } = await loadModel()
  rebind(model, meshes as SkinnedMesh[])
  const rig = rigFromSkeleton(meshes[0].skeleton)
  const buf = readFileSync(file('ual.glb'))
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '')
  return {
    rig,
    ual: { scene: gltf.scene, clips: gltf.animations },
    bvh: async (f) => new BVHLoader().parse(readFileSync(file(f), 'utf8')),
  }
}

describe('the dance clips', () => {
  let s: Sources
  const clips: [string, AnimationClip][] = []
  beforeAll(async () => {
    s = await nodeSources()
    for (const step of STEPS) clips.push([step.name, await clipFor(s, step.src, step.name, true)])
    clips.push(['idle', await clipFor(s, { kind: 'ual', clip: 'Dance_Loop' }, 'idle', true)])
    clips.push(['party', await clipFor(s, { kind: 'keyed', clip: 'party' }, 'party', false)])
  })

  it('never push a foot through the floor, and every one touches it', () => {
    for (const [name, clip] of clips) {
      const lows = contactHeights(s.rig, clip)
      expect(Math.min(...lows), name).toBeGreaterThan(-1e-4)
      expect(Math.min(...lows), name).toBeLessThan(1e-4)
    }
  })

  it('keep the hips near the spot (root locked, sway bounded)', () => {
    const pelvis = s.rig.index.get('pelvis')!
    const toWorld = s.rig.worldQuat[s.rig.parent[pelvis]]
    const v = new Vector3()
    for (const [name, clip] of clips) {
      expect(clip.tracks.some((t) => t.name.startsWith('root.')), name).toBe(false)
      const p = clip.tracks.find((t) => t.name === 'pelvis.position')!
      for (let i = 0; i < p.times.length; i++) {
        v.fromArray(p.values, i * 3).sub(s.rig.localPos[pelvis]).applyQuaternion(toWorld)
        expect(Math.abs(v.x), name).toBeLessThanOrEqual(SWAY_MAX + 1e-6)
        expect(Math.abs(v.z), name).toBeLessThanOrEqual(SWAY_MAX + 1e-6)
      }
    }
  })

  it('animate the body bones only, and the looping ones end where they start', () => {
    const allowed = new Set([...BODY_BONES.map((b) => `${b}.quaternion`), 'pelvis.position'])
    const a = new Quaternion()
    const b = new Quaternion()
    for (const [name, clip] of clips) {
      for (const t of clip.tracks) expect(allowed.has(t.name), `${name} ${t.name}`).toBe(true)
      expect(clip.tracks).toHaveLength(BODY_BONES.length + 1)
      if (name === 'party') continue
      for (const t of clip.tracks) {
        const n = t.times.length
        if (t.name.endsWith('.quaternion')) {
          a.fromArray(t.values, 0)
          b.fromArray(t.values, (n - 1) * 4)
          expect(Math.abs(a.dot(b)), `${name} ${t.name}`).toBeGreaterThan(0.9999)
        } else {
          for (let k = 0; k < 3; k++) expect(t.values[(n - 1) * 3 + k]).toBeCloseTo(t.values[k], 4)
        }
      }
    }
  })

  it('jumps leave the floor in Salto and the party', () => {
    for (const name of ['Salto', 'party']) {
      const lows = contactHeights(s.rig, clips.find(([n]) => n === name)![1])
      expect(Math.max(...lows), name).toBeGreaterThan(0.15)
    }
  })

  it('claps on every beat of Palmas: the hands are closest on the beat', () => {
    const clip = clips.find(([n]) => n === 'Palmas')![1]
    const gap = (beat: number) => handGap(s, clip, beat / KEYED.palmas.beats)
    for (const beat of [0, 1, 2, 3]) expect(gap(beat)).toBeLessThan(gap(beat + 0.5) * 0.6)
  })
})

/** Distance between the hands at a phase (0-1) of a clip, posing a copy of the rig. */
function handGap(s: Sources, clip: AnimationClip, phase: number): number {
  const rig = s.rig
  const q = rig.names.map(() => new Quaternion())
  const p = rig.names.map(() => new Vector3())
  const tracks = new Map(clip.tracks.map((t) => [t.name, t]))
  const frame = Math.round(phase * (clip.tracks[0].times.length - 1))
  for (let b = 0; b < rig.names.length; b++) {
    const t = tracks.get(`${rig.names[b]}.quaternion`)
    if (t) q[b].fromArray(t.values, frame * 4)
    else q[b].copy(rig.localQuat[b])
    const par = rig.parent[b]
    if (par < 0) {
      p[b].copy(rig.localPos[b])
      continue
    }
    p[b].copy(rig.localPos[b]).applyQuaternion(q[par]).add(p[par])
    q[b].premultiply(q[par])
  }
  return p[rig.index.get('hand_l')!].distanceTo(p[rig.index.get('hand_r')!])
}

describe('Dancer', () => {
  // A doll stand-in: the Dancer only uses the mixer.
  function setup(): { dancer: Dancer; mixer: AnimationMixer; clips: Clips } {
    const target = new Object3D()
    target.name = 'x'
    const mixer = new AnimationMixer(target)
    const clip = (name: string, d: number) =>
      new AnimationClip(name, d, [new NumberKeyframeTrack('x.position[x]', [0, d], [0, 1])])
    const clips: Clips = new Map<StepId, DanceClip>([
      [0, { clip: clip('a', 2), beats: 4, loop: true }],
      [1, { clip: clip('b', 1), beats: 2, loop: true }],
      ['party', { clip: clip('party', 4), beats: 8, loop: false }],
    ])
    return { dancer: new Dancer({ mixer } as unknown as Doll, clips), mixer, clips }
  }

  it('locks the clip phase to the bar (positions in sixteenths)', () => {
    const { dancer, mixer, clips } = setup()
    dancer.play(0, 32, 2.5)
    const action = mixer.existingAction(clips.get(0)!.clip)!
    dancer.syncTo(32)
    expect(action.time).toBeCloseTo(0)
    dancer.syncTo(40) // half a bar into a 4-beat clip
    expect(action.time).toBeCloseTo(1)
    dancer.syncTo(52) // one bar and a quarter: wraps around
    expect(action.time).toBeCloseTo(0.5)
    expect(action.timeScale).toBeCloseTo(2 / 2.5)
  })

  it('holds the last pose of a clip that does not loop', () => {
    const { dancer, mixer, clips } = setup()
    dancer.play('party', 0, 2)
    dancer.syncTo(64) // two bars: the party lasts 8 beats
    expect(mixer.existingAction(clips.get('party')!.clip)!.time).toBeCloseTo(4)
    dancer.syncTo(200)
    expect(mixer.existingAction(clips.get('party')!.clip)!.time).toBeCloseTo(4)
  })

  it('blends into the next step in 0.2 s', () => {
    const { dancer, mixer, clips } = setup()
    dancer.play(0, 0, 2)
    mixer.update(1)
    dancer.play(1, 16, 2)
    const a = mixer.existingAction(clips.get(0)!.clip)!
    const b = mixer.existingAction(clips.get(1)!.clip)!
    mixer.update(0.1)
    expect(a.getEffectiveWeight()).toBeCloseTo(0.5, 1)
    expect(b.getEffectiveWeight()).toBeCloseTo(0.5, 1)
    mixer.update(0.15)
    expect(a.getEffectiveWeight()).toBe(0)
    expect(b.getEffectiveWeight()).toBe(1)
    expect(dancer.playing).toBe(1)
  })

  it('keeps playing without a new blend when the same step comes again', () => {
    const { dancer, mixer, clips } = setup()
    dancer.play(0, 0, 2)
    mixer.update(1)
    dancer.play(0, 16, 2)
    mixer.update(0.05)
    expect(mixer.existingAction(clips.get(0)!.clip)!.getEffectiveWeight()).toBe(1)
  })

  it('restarts a clip that does not loop when it is played again', () => {
    const { dancer, mixer, clips } = setup()
    dancer.play('party', 0, 2)
    mixer.update(10) // the party clip is over and holds its last pose
    const action = mixer.existingAction(clips.get('party')!.clip)!
    expect(action.isRunning()).toBe(false)
    dancer.play('party', 0, 2)
    expect(action.isRunning()).toBe(true)
    expect(action.time).toBe(0)
  })
})
