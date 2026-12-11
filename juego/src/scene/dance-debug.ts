// Debug page (?ver=bailes): plays every step on a fake music clock, or any candidate
// source clip (UAL clip, BVH file with a frame range), to choose and check the dances.
// Extra params: bpm=96|126, step=<0-7|idle|party>, cycle (switch step every 2 bars),
// ual=<clip>, bvh=<file under bailes/>&a=<frame>&b=<frame>, beats=<n>, t=<fixed phase 0-1>,
// face0, turn=<deg>, out=<deg>, sway=<scale> (BVH options),
// sheet=<n> (n copies of the doll side by side at phases 0, 1/n, ... of the clip).
import { AnimationMixer, AnimationUtils, type AnimationClip } from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { MusicClock } from '../logic/clock'
import { bakeClips, clipFor, Dancer, loadSources, type Clips, type StepId } from './dances'
import type { Doll } from './doll'
import { contactHeights, makeLoop, toClip } from './motion'
import { bvhMotion } from './retarget'
import { STEPS } from './steps'
import type { Stage } from './stage'

export async function danceDebug(stage: Stage, doll: Doll): Promise<void> {
  const q = new URLSearchParams(location.search)
  const panel = document.createElement('div')
  panel.style.cssText =
    'position:fixed;left:6px;bottom:6px;right:6px;display:flex;flex-wrap:wrap;gap:4px;font:13px system-ui;z-index:9'
  const info = document.createElement('div')
  info.style.cssText = 'position:fixed;top:6px;right:6px;padding:4px 8px;font:12px monospace;background:#000a;color:#fff;border-radius:4px;white-space:pre'
  document.body.append(panel, info)

  const sources = await loadSources(doll)
  const clips: Clips = await bakeClips(sources)
  const lows = new Map<StepId, number>()
  for (const [id, dc] of clips) lows.set(id, Math.min(...contactHeights(sources.rig, dc.clip)))

  // Candidate source from the URL.
  let candidate: AnimationClip | null = null
  const beats = Number(q.get('beats') ?? 4)
  if (q.get('ual')) candidate = await clipFor(sources, { kind: 'ual', clip: q.get('ual')! }, 'ual', true)
  if (q.get('bvh')) {
    const bvh = await sources.bvh(q.get('bvh')!)
    const a = Number(q.get('a') ?? 0)
    const b = Number(q.get('b') ?? 0)
    const fps = (bvh.clip.tracks[0].times.length - 1) / bvh.clip.duration
    if (b > a) bvh.clip = AnimationUtils.subclip(bvh.clip, 'cut', a, b + 1, fps)
    const m = bvhMotion(sources.rig, bvh, {
      faceAtStart: q.has('face0'),
      turn: Number(q.get('turn') ?? 0),
      armOut: Number(q.get('out') ?? 0),
      swayScale: q.has('sway') ? Number(q.get('sway')) : undefined,
    })
    if (!q.has('noloop')) makeLoop(m)
    candidate = toClip(sources.rig, m, 'bvh')
  }
  if (candidate) {
    clips.set(99, { clip: candidate, beats, loop: true })
    lows.set(99, Math.min(...contactHeights(sources.rig, candidate)))
  }

  const bpm = Number(q.get('bpm') ?? 96)
  const clock = new MusicClock(bpm, 1)
  const now = (): number => performance.now() / 1000
  clock.start(now(), 0)
  const barSeconds = clock.stepDur() * 16
  const dancer = new Dancer(doll, clips)
  const fixed = q.has('t') ? Number(q.get('t')) : null

  const ids: StepId[] = [...STEPS.map((_, i) => i), 'idle', 'party', ...(candidate ? [99] : [])]
  const label = (id: StepId): string => (typeof id === 'number' ? (STEPS[id]?.name ?? 'candidato') : id)
  let cycle = q.has('cycle')
  const start = (id: StepId): void => {
    const pos = clock.position(now())
    dancer.play(id, fixed !== null ? 0 : Math.floor(pos / 16) * 16, barSeconds)
  }
  for (const id of ids) {
    const b = document.createElement('button')
    b.textContent = label(id)
    b.style.cssText = `padding:8px 10px;border:0;border-radius:8px;background:${typeof id === 'number' ? (STEPS[id]?.color ?? '#ccc') : '#ddd'}`
    b.onclick = () => {
      cycle = false
      start(id)
    }
    panel.append(b)
  }
  const first = q.get('step')
  const firstId: StepId = candidate ? 99 : first === 'idle' || first === 'party' ? first : Number(first ?? 0)
  dancer.play(firstId, 0, barSeconds)

  const sheet = Number(q.get('sheet') ?? 0)
  if (sheet > 1) {
    const dc = clips.get(firstId)!
    const gap = 0.8
    doll.root.visible = false
    for (let i = 0; i < sheet; i++) {
      const c = cloneSkinned(doll.root)
      c.visible = true
      c.position.x = (i - (sheet - 1) / 2) * gap
      stage.scene.add(c)
      const mixer = new AnimationMixer(c.children[0])
      const a = mixer.clipAction(dc.clip).play()
      a.time = (i / sheet) * dc.clip.duration
      mixer.update(0)
    }
    const cam = stage.camera
    const halfH = Math.tan((cam.fov * Math.PI) / 360)
    const dist = Math.max((sheet * gap) / 2 / (halfH * cam.aspect), 0.75 / halfH) + 0.6
    cam.position.set(0, 0.6, dist)
    cam.lookAt(0, 0.55, 0)
  }

  let lastBar = 0
  stage.onFrame(() => {
    const pos = clock.position(now())
    const bar = Math.floor(pos / 16)
    if (cycle && bar !== lastBar && bar % 2 === 0) {
      const cur = dancer.playing
      const next = typeof cur === 'number' ? (cur + 1) % STEPS.length : 0
      dancer.play(next, bar * 16, barSeconds)
    }
    lastBar = bar
    const id = dancer.playing!
    if (fixed !== null) {
      const dc = clips.get(id)!
      dancer.syncTo(fixed * dc.beats * 4)
    } else dancer.syncTo(pos)
    info.textContent =
      `${bpm} bpm  compás ${bar}  tiempo ${Math.floor(pos / 4) % 4 + 1}\n` +
      `${label(id)}  ${clips.get(id)!.clip.duration.toFixed(2)} s / ${clips.get(id)!.beats} tiempos\n` +
      `pie más bajo ${(lows.get(id)! * 100).toFixed(1)} cm (modelo)`
  })
}
