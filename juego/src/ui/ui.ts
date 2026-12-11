// The game's buttons and screens, as in the 2D demo. Plain DOM; the game logic lives in main.ts.
import type { Layers } from '../logic/save'
import type { Train } from '../logic/train'
import { RHYTHMS } from '../music/patterns'
import { DRESS_COLORS } from '../scene/doll'
import { STEPS } from '../scene/steps'
import './style.css'

// Icons copied from the demo (24×24 viewBox).
const RHYTHM_ICONS = [
  '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
  '<rect x="9" y="10" width="6" height="12" rx="1.5"/><path d="M12 2c2 2.5 3 4 3 5.5a3 3 0 0 1-6 0C9 6 10 4.5 12 2z"/>',
  '<path d="m12 2 3 6.5 7 .8-5.2 4.8 1.5 7L12 17.5 5.7 21l1.5-7L2 9.3l7-.8z"/>',
  '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
]
export const LAYERS: { id: keyof Layers; name: string; icon: string }[] = [
  { id: 'drum', name: 'Tambores', icon: '<ellipse cx="12" cy="7" rx="8" ry="3"/><path d="M4 9.5v8c0 1.7 3.6 3 8 3s8-1.3 8-3v-8c0 1.7-3.6 3-8 3s-8-1.3-8-3z"/>' },
  { id: 'shk', name: 'Maracas', icon: '<circle cx="9" cy="8.5" r="6"/><rect x="12.6" y="11" width="3.2" height="11" rx="1.6" transform="rotate(-42 14 12)"/>' },
  { id: 'bass', name: 'Bajo', icon: '<path d="M2 12c2-7 4-7 6 0s4 7 6 0 4-7 6 0" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>' },
  { id: 'lead', name: 'Melodía', icon: '<path d="M9 4v11.2A3.5 3.5 0 1 0 11 18V8l8-2v7.2A3.5 3.5 0 1 0 21 16V2z"/>' },
]
const SPEEDS = [
  { name: 'Lento', icon: '<path d="M3 15a8 6.5 0 0 1 16 0z"/><circle cx="20.5" cy="13" r="2.5"/><rect x="5" y="15" width="3" height="4.5" rx="1.3"/><rect x="14" y="15" width="3" height="4.5" rx="1.3"/>' },
  { name: 'Normal', icon: '<circle cx="12" cy="5" r="3.2"/><path d="M12 9v7l-3.5 6M12 16l3.5 6M7 12.5h10" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' },
  { name: 'Rápido', icon: '<ellipse cx="9" cy="6" rx="2.2" ry="5.2"/><ellipse cx="15" cy="6" rx="2.2" ry="5.2"/><circle cx="12" cy="15.5" r="6.5"/>' },
]
const PLAY_ICON = '<path d="M6 3v18l16-9z"/>'
const STOP_ICON = '<rect x="4" y="4" width="16" height="16" rx="4"/>'
const CONFETTI_COLORS = ['#ff3d8b', '#ffd23f', '#1ec8c8', '#ff8a3d', '#86de5a', '#b98bff']

export interface UIHandlers {
  start(): void
  go(): void
  step(i: number): void
  slot(i: number): void
  rhythm(i: number): void
  layer(i: number): void
  speed(i: number): void
  dress(i: number): void
}

export interface MusicState {
  rhythm: number
  layers: Layers
  speed: number
  playing: boolean
}

export interface UI {
  /** The canvas inside the stage box, for the 3D scene. */
  canvas: HTMLCanvasElement
  /** Loading bar on the start screen; null hides it. */
  progress(frac: number | null): void
  hideStart(): void
  paintTrain(t: Train): void
  setThumbs(urls: string[]): void
  paintDress(i: number): void
  paintMusic(m: MusicState): void
  setDancing(on: boolean): void
  setGo(stop: boolean): void
  markSlot(i: number): void
  countIn(beat: number | null): void
  shakeTrain(): void
  confetti(): void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  parent?.appendChild(e)
  return e
}

const svg = (body: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`

/** Says a word with the browser's Spanish voice, if there is one. */
export function speak(txt: string): void {
  try {
    const sy = window.speechSynthesis
    if (!sy) return
    sy.cancel()
    const u = new SpeechSynthesisUtterance(txt)
    const v = sy.getVoices().find((x) => /^es/i.test(x.lang))
    if (v) u.voice = v
    u.lang = v ? v.lang : 'es-US'
    u.rate = 0.95
    u.pitch = 1.25
    sy.speak(u)
  } catch {
    /* no voice: the picture and the rehearsal are enough */
  }
}

export function createUI(root: HTMLElement, h: UIHandlers): UI {
  // Start screen
  const start = el('div', 'start', document.body)
  start.innerHTML = '<h1>Candi <em>Baila</em></h1>'
  const startBtn = el('button', '', start)
  startBtn.setAttribute('aria-label', 'Empezar a jugar')
  startBtn.innerHTML = svg(PLAY_ICON)
  const bar = el('div', 'bar', start)
  const barFill = el('span', '', bar)
  bar.hidden = true
  const hint = el('p', '', start)
  hint.textContent = 'Toca el botón verde para prender la música.'
  startBtn.onclick = () => h.start()

  // Layout
  const app = el('div', 'app', root)
  const top = el('div', 'top', app)
  const stage = el('div', 'stage', top)
  const canvas = el('canvas', '', stage)
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', 'Candi en la sala')
  const count = el('div', 'count', stage)
  count.hidden = true
  count.innerHTML = '<span></span><span></span><span></span><span></span>'
  const side = el('div', 'side', top)
  const go = el('button', 'go', side)
  go.onclick = () => h.go()
  const swatches = el('div', 'swatches', side)
  swatches.setAttribute('role', 'group')
  swatches.setAttribute('aria-label', 'Color del vestido')
  const dressBtns = DRESS_COLORS.map((c, i) => {
    const b = el('button', '', swatches)
    b.style.setProperty('--c', c)
    b.setAttribute('aria-label', 'Vestido ' + (i + 1))
    b.onclick = () => h.dress(i)
    return b
  })

  const train = el('div', 'train', app)
  train.setAttribute('role', 'group')
  train.setAttribute('aria-label', 'Tren de pasos')
  const slots = Array.from({ length: 8 }, (_, i) => {
    const b = el('button', 'slot', train)
    b.onclick = () => h.slot(i)
    return b
  })

  const lib = el('div', 'lib', app)
  lib.setAttribute('role', 'group')
  lib.setAttribute('aria-label', 'Biblioteca de pasos')
  const stepImgs = STEPS.map((st, i) => {
    const b = el('button', 'step', lib)
    b.style.setProperty('--c', st.color)
    const img = el('img', 'mini', b)
    img.alt = ''
    img.hidden = true
    el('span', '', b).textContent = st.name
    b.onclick = () => h.step(i)
    return img
  })

  const music = el('div', 'music', app)
  const group = (label: string) => {
    const g = el('div', 'grp', music)
    g.setAttribute('role', 'group')
    g.setAttribute('aria-label', label)
    return g
  }
  const pad = (parent: HTMLElement, name: string, icon: string, color: string | null, on: () => void) => {
    const b = el('button', 'pad', parent)
    if (color) b.style.setProperty('--k', color)
    b.innerHTML = `${svg(icon)}<span>${name}</span>`
    b.onclick = on
    return b
  }
  const rGrp = group('Ritmos')
  const rBtns = RHYTHMS.map((r, i) => pad(rGrp, r.name, RHYTHM_ICONS[i], r.color, () => h.rhythm(i)))
  const lGrp = group('Instrumentos')
  const lBtns = LAYERS.map((l, i) => pad(lGrp, l.name, l.icon, null, () => h.layer(i)))
  const sGrp = group('Velocidad')
  const sBtns = SPEEDS.map((s, i) => pad(sGrp, s.name, s.icon, null, () => h.speed(i)))

  const confettiCanvas = el('canvas', 'confetti', document.body)
  confettiCanvas.hidden = true

  let thumbs: string[] = []
  const painted: (number | null | undefined)[] = []
  let lastTrain: Train = []
  let nowSlot = -1

  function fillSlot(b: HTMLButtonElement, id: number): void {
    b.innerHTML = ''
    if (thumbs[id]) {
      const img = el('img', 'mini', b)
      img.alt = ''
      img.src = thumbs[id]
    }
  }

  function paintTrain(t: Train): void {
    lastTrain = t.slice()
    const next = t.indexOf(null)
    t.forEach((id, i) => {
      const b = slots[i]
      b.classList.toggle('next', i === next)
      if (painted[i] === id) return
      painted[i] = id
      b.classList.toggle('full', id != null)
      if (id != null) {
        b.style.setProperty('--c', STEPS[id].color)
        fillSlot(b, id)
        b.setAttribute('aria-label', `Vagón ${i + 1}: ${STEPS[id].name}. Toca para quitarlo`)
      } else {
        b.innerHTML = ''
        b.setAttribute('aria-label', `Vagón ${i + 1} vacío`)
      }
    })
  }

  function setGo(stop: boolean): void {
    go.innerHTML = `${svg(stop ? STOP_ICON : PLAY_ICON)}<span>${stop ? 'Parar' : 'A bailar'}</span>`
    go.setAttribute('aria-label', stop ? 'Parar' : 'A bailar')
  }
  setGo(false)

  function confetti(): void {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const g = confettiCanvas.getContext('2d')
    if (!g) return
    confettiCanvas.hidden = false
    const W = (confettiCanvas.width = innerWidth)
    const H = (confettiCanvas.height = innerHeight)
    const ps = Array.from({ length: 140 }, () => ({
      x: Math.random() * W,
      y: -Math.random() * H * 0.6,
      vx: (Math.random() - 0.5) * 3,
      vy: 2 + Math.random() * 4,
      s: 6 + Math.random() * 8,
      r: Math.random() * 6,
      c: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    }))
    const t0 = performance.now()
    const draw = (t: number) => {
      g.clearRect(0, 0, W, H)
      for (const p of ps) {
        p.x += p.vx
        p.y += p.vy
        p.r += 0.15
        g.save()
        g.translate(p.x, p.y)
        g.rotate(p.r)
        g.fillStyle = p.c
        g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2)
        g.restore()
      }
      if (t - t0 < 4000) requestAnimationFrame(draw)
      else {
        g.clearRect(0, 0, W, H)
        confettiCanvas.hidden = true
      }
    }
    requestAnimationFrame(draw)
  }

  return {
    canvas,
    progress: (frac) => {
      bar.hidden = frac === null
      startBtn.disabled = frac !== null
      if (frac !== null) barFill.style.width = `${Math.round(Math.min(Math.max(frac, 0), 1) * 100)}%`
    },
    hideStart: () => (start.hidden = true),
    paintTrain,
    setThumbs: (urls) => {
      thumbs = urls
      stepImgs.forEach((img, i) => {
        if (!urls[i]) return
        img.src = urls[i]
        img.hidden = false
      })
      painted.length = 0
      paintTrain(lastTrain)
    },
    paintDress: (i) => dressBtns.forEach((b, j) => b.setAttribute('aria-pressed', String(j === i))),
    paintMusic: (m) => {
      rBtns.forEach((b, i) => {
        b.setAttribute('aria-pressed', String(i === m.rhythm))
        b.classList.toggle('beat', m.playing && i === m.rhythm)
      })
      lBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(m.layers[LAYERS[i].id])))
      sBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === m.speed)))
    },
    setDancing: (on) => document.body.classList.toggle('dancing', on),
    setGo,
    markSlot: (i) => {
      if (i === nowSlot) return
      if (nowSlot >= 0) slots[nowSlot].classList.remove('now')
      if (i >= 0) slots[i].classList.add('now')
      nowSlot = i
    },
    countIn: (beat) => {
      count.hidden = beat === null
      if (beat !== null) Array.from(count.children).forEach((e, i) => e.classList.toggle('on', i <= beat))
    },
    shakeTrain: () => {
      train.classList.remove('shake')
      void train.offsetWidth
      train.classList.add('shake')
    },
    confetti,
  }
}
