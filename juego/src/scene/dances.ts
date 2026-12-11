// Loads the dance clips (UAL, CMU mocap, hand-keyed) for the doll and plays them on the beat.
import { LoopOnce, LoopRepeat, type AnimationAction, type AnimationClip, type Object3D, type Skeleton } from 'three'
import { BVHLoader } from 'three/examples/jsm/loaders/BVHLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Doll } from './doll'
import { makeLoop, rigFromSkeleton, toClip, type Motion, type RigInfo } from './motion'
import { KEYED, keyedMotion } from './poses'
import { bvhMotion, ualMotion, type BvhOptions } from './retarget'
import { STEPS, timeScaleFor, type StepSource } from './steps'

const BASE = `${import.meta.env.BASE_URL}bailes/`
const FADE = 0.2 // seconds of blend between steps

/** Idle: UAL's small bouncing dance, hands on the hips, one bounce per beat. */
const IDLE: StepSource = { kind: 'ual', clip: 'Dance_Loop' }
const IDLE_BEATS = 2

export type StepId = number | 'idle' | 'party'

export interface DanceClip {
  clip: AnimationClip
  /** beats one pass of the clip lasts */
  beats: number
  loop: boolean
}

export type Clips = Map<StepId, DanceClip>

/** Extra per-file options for the BVH pieces. */
const BVH_OPTIONS: Record<string, BvhOptions> = {
  'meneo.bvh': { armOut: 18 },
  'vuelta.bvh': { turn: 360, armOut: 25 },
  'lado.bvh': { armOut: 10, swayScale: 0.5 },
}

export interface Sources {
  rig: RigInfo
  ual: { scene: Object3D; clips: AnimationClip[] }
  bvh: (file: string) => Promise<{ skeleton: Skeleton; clip: AnimationClip }>
}

/** Where the clips come from: the doll's rest pose, the UAL file and the BVH pieces. */
export async function loadSources(doll: Doll): Promise<Sources> {
  const rig = rigFromSkeleton(doll.skeleton)
  const gltf = await new GLTFLoader().loadAsync(`${BASE}ual.glb`)
  const loader = new BVHLoader()
  return {
    rig,
    ual: { scene: gltf.scene, clips: gltf.animations },
    bvh: async (file) => loader.parse(await (await fetchOk(`${BASE}${file}`)).text()),
  }
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`dances: ${url} → ${res.status}`)
  return res
}

/** Motion for one source (UAL clip name, BVH file, or hand-keyed dance name). */
export async function motionFor(s: Sources, src: StepSource): Promise<Motion> {
  if (src.kind === 'ual') {
    const clip = s.ual.clips.find((c) => c.name === src.clip)
    if (!clip) throw new Error(`dances: no UAL clip ${src.clip}`)
    return ualMotion(s.rig, clip, s.ual.scene)
  }
  if (src.kind === 'bvh') return bvhMotion(s.rig, await s.bvh(src.file), BVH_OPTIONS[src.file])
  const d = KEYED[src.clip]
  if (!d) throw new Error(`dances: no keyed dance ${src.clip}`)
  return keyedMotion(s.rig, d)
}

/** Bakes one source into a clip ready for the doll's mixer. */
export async function clipFor(s: Sources, src: StepSource, name: string, loop: boolean): Promise<AnimationClip> {
  const m = await motionFor(s, src)
  if (loop) makeLoop(m)
  return toClip(s.rig, m, name)
}

/** All the steps plus `idle` and `party`, retargeted to the doll. */
export async function loadClips(doll: Doll): Promise<Clips> {
  return bakeClips(await loadSources(doll))
}

export async function bakeClips(s: Sources): Promise<Clips> {
  const clips: Clips = new Map()
  await Promise.all(
    STEPS.map(async (step, i) => {
      clips.set(i, { clip: await clipFor(s, step.src, step.name, true), beats: step.beats, loop: true })
    }),
  )
  clips.set('idle', { clip: await clipFor(s, IDLE, 'idle', true), beats: IDLE_BEATS, loop: true })
  clips.set('party', { clip: await clipFor(s, { kind: 'keyed', clip: 'party' }, 'party', false), beats: KEYED.party.beats, loop: false })
  return clips
}

/** Plays the dance clips on the doll, locked to the music's bars. */
export class Dancer {
  private current: { id: StepId; action: AnimationAction; barStart: number; beats: number; loop: boolean } | null =
    null

  constructor(
    private readonly doll: Doll,
    private readonly clips: Clips,
  ) {}

  /**
   * Starts a step (or idle/party) at `barStart` (a position in sixteenths) with a short
   * blend from whatever was playing. `barSeconds` sets the speed when not synced.
   */
  play(id: StepId, barStart: number, barSeconds: number): void {
    const dc = this.clips.get(id)
    if (!dc) throw new Error(`dancer: no clip for ${String(id)}`)
    const action = this.doll.mixer.clipAction(dc.clip)
    action.timeScale = timeScaleFor(dc.clip.duration, dc.beats, barSeconds)
    const prev = this.current
    this.current = { id, action, barStart, beats: dc.beats, loop: dc.loop }
    if (prev && prev.action === action) {
      // Same clip: a loop keeps going with a new phase origin; a one-shot starts over.
      if (!dc.loop) action.reset().play()
      return
    }
    action.reset()
    action.setLoop(dc.loop ? LoopRepeat : LoopOnce, Infinity)
    action.clampWhenFinished = !dc.loop
    action.play()
    if (prev) action.crossFadeFrom(prev.action, FADE, false)
    else action.fadeIn(FADE)
  }

  /** Puts the clip at the phase of `position` (sixteenths, from the MusicClock). */
  syncTo(position: number): void {
    const c = this.current
    if (!c) return
    const phase = (position - c.barStart) / 4 / c.beats
    const d = c.action.getClip().duration
    c.action.time = c.loop ? (phase - Math.floor(phase)) * d : Math.min(Math.max(phase, 0), 1) * d
  }

  /** The step playing now, if any. */
  get playing(): StepId | null {
    return this.current?.id ?? null
  }
}
