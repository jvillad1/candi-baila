// Still pictures of the doll in each step's key pose, for the step buttons and the wagons.
import {
  ACESFilmicToneMapping,
  AnimationMixer,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { Clips } from '../scene/dances'
import type { Doll } from '../scene/doll'
import { STEPS } from '../scene/steps'

export const THUMB_W = 160
export const THUMB_H = 200

/** Phase (0-1) of each step's clip that reads best as a still, same order as STEPS. */
const KEY_PHASE = [0.25, 0.375, 0.125, 0, 0.125, 0.125, 0.5, 0.75]

interface Studio {
  doll: Doll
  canvas: HTMLCanvasElement
  renderer: WebGLRenderer
  scene: Scene
  camera: PerspectiveCamera
  mixer: AnimationMixer
}

// Kept between calls: the pictures are redrawn when the dress colour changes,
// and a new WebGL context each time would stall the music for a moment.
let studio: Studio | null = null

function makeStudio(doll: Doll): Studio {
  const canvas = document.createElement('canvas')
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(THUMB_W, THUMB_H, false)
  renderer.setClearColor(0x000000, 0)
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05

  const scene = new Scene()
  scene.add(new HemisphereLight('#fff1d6', '#c98a5a', 1.3))
  const sun = new DirectionalLight('#ffe2b8', 2.2)
  sun.position.set(1.5, 3, 4)
  scene.add(sun)

  // A copy of the doll: shares geometry and materials, so it wears the current dress.
  const copy = cloneSkinned(doll.root)
  copy.position.set(0, 0, 0)
  scene.add(copy)

  // Full body with room for raised arms and jumps.
  const camera = new PerspectiveCamera(30, THUMB_W / THUMB_H, 0.1, 20)
  camera.position.set(0, 0.74, 2.65)
  camera.lookAt(0, 0.65, 0)

  return { doll, canvas, renderer, scene, camera, mixer: new AnimationMixer(copy.children[0]) }
}

const yieldToMain = () => new Promise<void>((r) => setTimeout(r, 0))

/** Renders the doll (with its current dress) in each step's key pose; returns PNG data URLs. */
export async function renderThumbs(doll: Doll, clips: Clips): Promise<string[]> {
  if (studio?.doll !== doll) {
    studio?.renderer.dispose()
    studio = makeStudio(doll)
  }
  const { canvas, renderer, scene, camera, mixer } = studio
  const out: string[] = []
  for (let i = 0; i < STEPS.length; i++) {
    const dc = clips.get(i)
    mixer.stopAllAction()
    if (dc) {
      const action = mixer.clipAction(dc.clip)
      action.play()
      action.time = (KEY_PHASE[i] ?? 0) * dc.clip.duration
      mixer.update(0)
    }
    renderer.render(scene, camera)
    out.push(canvas.toDataURL('image/png'))
    await yieldToMain() // one picture per task, so the audio scheduler keeps its timing
  }
  mixer.stopAllAction()
  return out
}
