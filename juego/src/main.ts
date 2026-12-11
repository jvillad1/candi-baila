import { AudioEngine } from './audio/engine'
import { Samples } from './audio/samples'
import { MusicClock } from './logic/clock'
import { loadSave, writeSave, type SaveV1 } from './logic/save'
import { addStep, danceAt, loopBars, removeAt } from './logic/train'
import { RHYTHMS } from './music/patterns'
import { Dancer, loadClips, type Clips, type StepId } from './scene/dances'
import { loadDoll, type Doll } from './scene/doll'
import { loadRoom } from './scene/room'
import { createStage, type Stage } from './scene/stage'
import { STEPS } from './scene/steps'

const params = new URLSearchParams(location.search)

if (params.get('ver') === 'bailes') bootDebug()
else void bootGame()

/** Dance debug page (?ver=bailes): the room and the doll full screen, no game. */
function bootDebug(): void {
  const host = document.getElementById('app')!
  host.style.cssText = 'position:fixed;inset:0'
  document.body.style.margin = '0'
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'width:100%;height:100%;display:block'
  host.appendChild(canvas)
  const stage = createStage(canvas)
  fpsMeter(stage)
  loadDoll(stage)
    .then(async (doll) => {
      await (await import('./scene/dance-debug')).danceDebug(stage, doll)
      stage.onFrame((dt) => doll.update(dt))
    })
    .catch((e) => console.error('doll failed', e))
  loadRoom(stage).catch((e) => console.error('room failed', e))
}

const PARTY_SECONDS = 4.2
const PARTY_CLIP_SECONDS = 3.6 // the bow and jumps; the last pose holds until the party ends
const BLINK = 0.13

async function bootGame(): Promise<void> {
  const { createUI, speak, LAYERS } = await import('./ui/ui')
  const { renderThumbs } = await import('./ui/thumbs')

  const S: SaveV1 = loadSave(localStorage)
  const save = () => writeSave(localStorage, S)

  let ctx: AudioContext | null = null
  let engine: AudioEngine | null = null
  let clock: MusicClock | null = null
  let playing = false
  let mode: 'build' | 'dancing' | 'party' = 'build'
  let loop: 4 | 8 = 4
  let preview: { id: number; start: number } | null = null
  let partyT0 = 0
  let wake: WakeLockSentinel | null = null
  let scene: { doll: Doll; clips: Clips; dancer: Dancer } | null = null

  const now = () => (ctx ? ctx.currentTime : performance.now() / 1000)
  const paintMusic = () => ui.paintMusic({ rhythm: S.rhythm, layers: S.layers, speed: S.speed, playing })

  const ui = createUI(document.getElementById('app')!, {
    start: () => void startGame(),
    go: () => {
      if (mode === 'party') return
      if (mode === 'dancing') endDance()
      else startDance()
    },
    step: tapStep,
    slot: (i) => {
      if (mode !== 'build' || S.train[i] == null) return
      S.train = removeAt(S.train, i)
      engine?.fx('del')
      ui.paintTrain(S.train)
      save()
    },
    rhythm: (i) => {
      if (!engine) return
      if (i === S.rhythm && playing && mode === 'build') {
        stopMusic()
        return
      }
      S.rhythm = i
      engine.setRhythm(i)
      if (!playing) startMusic(0)
      paintMusic()
      save()
    },
    layer: (i) => {
      const id = LAYERS[i].id
      S.layers = { ...S.layers, [id]: !S.layers[id] }
      engine?.setLayers(S.layers)
      engine?.fx('tap')
      paintMusic()
      save()
    },
    speed: (i) => {
      S.speed = i as SaveV1['speed']
      engine?.setSpeed(S.speed)
      engine?.fx('tap')
      paintMusic()
      save()
    },
    dress: (i) => {
      S.dress = i as SaveV1['dress']
      scene?.doll.setDress(S.dress)
      engine?.fx('tap')
      ui.paintDress(S.dress)
      save()
      refreshThumbs()
    },
  })
  ui.paintTrain(S.train)
  ui.paintDress(S.dress)
  paintMusic()

  const stage = createStage(ui.canvas)
  fpsMeter(stage)
  loadRoom(stage).catch((e) => console.error('room failed', e))
  const sceneReady = (async () => {
    try {
      const doll = await loadDoll(stage)
      doll.setDress(S.dress)
      const clips = await loadClips(doll)
      scene = { doll, clips, dancer: new Dancer(doll, clips) }
      refreshThumbs()
    } catch (e) {
      console.error('doll failed', e)
    }
  })()

  // Thumbnails show the current dress: redraw them (once at a time) when it changes.
  let thumbsBusy = false
  let thumbsAgain = false
  function refreshThumbs(): void {
    if (!scene) return
    if (thumbsBusy) {
      thumbsAgain = true
      return
    }
    thumbsBusy = true
    renderThumbs(scene.doll, scene.clips)
      .then((urls) => ui.setThumbs(urls))
      .catch((e) => console.warn('thumbs failed', e))
      .finally(() => {
        thumbsBusy = false
        if (thumbsAgain) {
          thumbsAgain = false
          refreshThumbs()
        }
      })
  }

  // ---- audio ----

  async function startGame(): Promise<void> {
    if (ctx) return
    // iOS: the context is created and resumed inside the tap.
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
    void ctx.resume()
    unlock(ctx)
    const samples = new Samples()
    clock = new MusicClock(RHYTHMS[S.rhythm].bpm, 1)
    engine = new AudioEngine(ctx, samples, clock)
    engine.setRhythm(S.rhythm)
    engine.setLayers(S.layers)
    engine.setSpeed(S.speed)
    engine.onStep = onStep

    let soundFrac = 0
    let sceneDone = false
    const show = () => ui.progress(Math.min(soundFrac, sceneDone ? 1 : 0.95))
    show()
    const sounds = samples
      .load(`${import.meta.env.BASE_URL}sonidos/manifest.json`, ctx, (d, t) => {
        soundFrac = t ? d / t : 1
        show()
      })
      .catch(() => {
        /* no manifest: play on without samples */
      })
    await Promise.all([sounds, sceneReady.then(() => ((sceneDone = true), show()))])
    ui.progress(null)
    ui.hideStart()
    startMusic(0)
  }

  function startMusic(from: number): void {
    engine?.start(from)
    playing = true
    paintMusic()
  }

  function stopMusic(): void {
    engine?.stop()
    playing = false
    paintMusic()
  }

  /** Claps and stomps on every beat of the Palmas and Zapateo wagons. */
  function onStep(n: number, t: number): void {
    if (mode !== 'dancing' || n < 0 || n % 4 !== 0) return
    const m = danceAt(n, S.train, loop)
    if (m.kind !== 'step' || m.step == null) return
    const sound = STEPS[m.step].sound
    if (sound) engine?.hit(sound, 'x', t, 1)
  }

  // ---- building the train ----

  function tapStep(i: number): void {
    if (mode !== 'build') return
    speak(STEPS[i].name)
    if (clock) preview = { id: i, start: clock.position(now()) }
    const r = addStep(S.train, i)
    if (!r.added) {
      engine?.fx('full')
      ui.shakeTrain()
      return
    }
    S.train = r.train
    engine?.fx('add')
    ui.paintTrain(S.train)
    save()
  }

  // ---- dancing ----

  function startDance(): void {
    if (!engine || mode !== 'build') return
    loop = loopBars(S.train)
    preview = null
    mode = 'dancing'
    ui.setDancing(true)
    ui.setGo(true)
    startMusic(-16)
    try {
      navigator.wakeLock
        ?.request('screen')
        .then((w) => (wake = w))
        .catch(() => {})
    } catch {
      /* no wake lock */
    }
  }

  /** Stop (or 32 bars): the party, then back to building with the train intact. */
  function endDance(): void {
    stopMusic()
    ui.countIn(null)
    ui.markSlot(-1)
    void wake?.release().catch(() => {})
    wake = null
    mode = 'party'
    partyT0 = now()
    engine?.fx('fanfare')
    ui.confetti()
    setTimeout(() => {
      mode = 'build'
      ui.setDancing(false)
      ui.setGo(false)
    }, PARTY_SECONDS * 1000)
  }

  // ---- every frame: the pose follows the audio clock ----

  let shown: { id: StepId; barStart: number; barSec: number } | null = null
  let nextBlink = 2
  let blinkEnd = 0

  stage.onFrame((dt) => {
    if (!scene) return
    const { doll, dancer } = scene
    doll.update(dt) // mixer first, then the phase for the next frame (keeps the pose with the audio)

    const t = now()
    const barSec = clock ? clock.stepDur() * 16 : 2
    const pos = clock ? clock.position(t) : 0
    const beatGlow = () => Math.exp(-4 * ((((pos / 4) % 1) + 1) % 1)) // flash on each beat
    let id: StepId = 'idle'
    let barStart = 0
    let sec = barSec
    let sync: number | null = pos
    let glow = 0

    if (mode === 'party') {
      sec = PARTY_CLIP_SECONDS / 2 // the party clip lasts 8 beats = 2 bars
      id = 'party'
      sync = (t - partyT0) / (sec / 16)
      glow = 0.5
    } else if (mode === 'dancing') {
      const m = danceAt(pos, S.train, loop)
      if (m.kind === 'end') {
        endDance()
        return
      }
      if (m.kind === 'count') {
        ui.countIn(m.beat)
        barStart = -16
      } else {
        ui.countIn(null)
        ui.markSlot(m.wagon)
        id = m.step ?? 'idle'
        barStart = m.bar * 16
      }
      glow = pos < 0 ? 0.2 : beatGlow()
    } else if (preview && pos < preview.start + 16) {
      // Rehearsal: one bar of the step just tapped.
      id = preview.id
      barStart = preview.start
      glow = playing ? beatGlow() : 0
    } else {
      preview = null
      if (playing) glow = beatGlow()
      else {
        sec = barSec * 1.5 // calm, free-running idle when the music is off
        sync = null
      }
    }

    if (!shown || shown.id !== id || shown.barStart !== barStart || shown.barSec !== sec) {
      dancer.play(id, barStart, sec)
      shown = { id, barStart, barSec: sec }
    }
    if (sync !== null) dancer.syncTo(sync)
    stage.setBeatGlow(glow)

    // Blink every few seconds.
    const w = performance.now() / 1000
    if (w > nextBlink) {
      blinkEnd = w + BLINK
      nextBlink = w + 2.4 + Math.random() * 3
    }
    doll.setBlink(w < blinkEnd)
  })
}

/** Plays one silent sample inside the tap (older iOS needs it to unmute Web Audio). */
function unlock(ctx: AudioContext): void {
  try {
    const src = ctx.createBufferSource()
    src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate)
    src.connect(ctx.destination)
    src.start()
  } catch {
    /* ignore */
  }
}

/** ?fps shows the frame rate in a corner. */
function fpsMeter(stage: Stage): void {
  if (!params.has('fps')) return
  const el = document.createElement('div')
  el.style.cssText =
    'position:fixed;top:6px;left:6px;padding:2px 6px;font:12px monospace;background:#0008;color:#fff;border-radius:4px;z-index:30'
  document.body.appendChild(el)
  let acc = 0
  let frames = 0
  stage.onFrame((dt) => {
    acc += dt
    frames++
    if (acc >= 0.5) {
      el.textContent = `${Math.round(frames / acc)} fps`
      acc = 0
      frames = 0
    }
  })
}
