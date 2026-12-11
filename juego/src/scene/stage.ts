import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SpotLight,
  Vector3,
  WebGLRenderer,
} from 'three'
import { QualityGovernor } from './quality'

/** Where the doll stands (floor level at the rug) and how tall she is. */
export const DANCE_SPOT = new Vector3(0, 0.03, 0)
export const DOLL_HEIGHT = 1.1

const FOV = 35
const FILL = 0.75 // doll height as a share of canvas height
const DANCE_WIDTH = 1.2 // metres that must fit across (arms out, side steps) on narrow screens

export interface Stage {
  renderer: WebGLRenderer
  scene: Scene
  camera: PerspectiveCamera
  onFrame(cb: (dt: number) => void): void
  setBeatGlow(x: number): void
}

export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new WebGLRenderer({ canvas, antialias: true })
  const dpr = window.devicePixelRatio || 1
  renderer.setPixelRatio(Math.min(dpr, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05

  const scene = new Scene()
  scene.background = new Color('#f4b76a')

  // Camera at chest height, distance chosen so the doll fills FILL of the canvas height
  // (or, on a narrow canvas, so DANCE_WIDTH fits across).
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 40)
  const halfTan = Math.tan((FOV / 2) * (Math.PI / 180))
  const target = new Vector3(DANCE_SPOT.x, DANCE_SPOT.y + DOLL_HEIGHT * 0.5, DANCE_SPOT.z)
  function frame(aspect: number): void {
    const dist = Math.max(DOLL_HEIGHT / FILL / 2 / halfTan, DANCE_WIDTH / 2 / (halfTan * aspect))
    camera.aspect = aspect
    camera.position.set(0, DANCE_SPOT.y + DOLL_HEIGHT * 0.75, dist)
    camera.lookAt(target)
    camera.updateProjectionMatrix()
  }

  scene.add(new HemisphereLight('#fff1d6', '#c98a5a', 1.0))

  const sun = new DirectionalLight('#ffd9a0', 2.2)
  sun.position.set(2.5, 4, 3)
  sun.target.position.copy(target)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 12 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.0005
  scene.add(sun, sun.target)

  // Spotlight that pulses with the beat.
  const spot = new SpotLight('#ffe3f2', 20, 12, 0.55, 0.6, 2)
  spot.position.set(0, 3.2, 1.8)
  spot.target.position.copy(target)
  scene.add(spot, spot.target)
  const SPOT_BASE = 20
  const SPOT_GAIN = 50

  const governor = new QualityGovernor({ canLowerPixelRatio: renderer.getPixelRatio() > 1 })

  // The canvas fills its parent element (the stage box of the game, or the whole window).
  const host = canvas.parentElement
  function resize(): void {
    const w = Math.max(1, host?.clientWidth || window.innerWidth)
    const h = Math.max(1, host?.clientHeight || window.innerHeight)
    renderer.setSize(w, h, false)
    frame(w / h)
  }
  resize()
  if (host && typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(host)
  else window.addEventListener('resize', resize)

  const callbacks: Array<(dt: number) => void> = []
  let last = performance.now()
  renderer.setAnimationLoop((now: number) => {
    const raw = (now - last) / 1000
    const dt = Math.min(raw, 0.1)
    last = now
    for (const cb of callbacks) cb(dt)
    renderer.render(scene, camera)

    const action = governor.push(raw)
    if (action === 'lowerPixelRatio') {
      console.info('quality: low fps, pixel ratio -> 1')
      renderer.setPixelRatio(1)
      resize()
    } else if (action === 'disableShadows') {
      console.info('quality: low fps, shadows off')
      renderer.shadowMap.enabled = false
      sun.castShadow = false
      scene.traverse((o) => {
        const m = (o as { material?: { needsUpdate: boolean } | Array<{ needsUpdate: boolean }> }).material
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true))
        else if (m) m.needsUpdate = true
      })
    }
  })

  return {
    renderer,
    scene,
    camera,
    onFrame: (cb) => void callbacks.push(cb),
    setBeatGlow: (x) => {
      spot.intensity = SPOT_BASE + SPOT_GAIN * Math.min(Math.max(x, 0), 1)
    },
  }
}
