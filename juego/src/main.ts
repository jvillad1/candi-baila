import { CapsuleGeometry, Mesh, MeshStandardMaterial } from 'three'
import { loadRoom } from './scene/room'
import { createStage, DANCE_SPOT, DOLL_HEIGHT } from './scene/stage'

const canvas = document.createElement('canvas')
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block'
document.body.style.margin = '0'
document.getElementById('app')!.appendChild(canvas)

const stage = createStage(canvas)

// Placeholder doll (task 5 replaces it): ~1.1 tall, feet on the dance spot.
const radius = 0.22
const placeholder = new Mesh(
  new CapsuleGeometry(radius, DOLL_HEIGHT - 2 * radius, 8, 16),
  new MeshStandardMaterial({ color: '#ffd6e8', roughness: 0.7 }),
)
placeholder.position.set(DANCE_SPOT.x, DANCE_SPOT.y + DOLL_HEIGHT / 2, DANCE_SPOT.z)
placeholder.castShadow = true
stage.scene.add(placeholder)

if (new URLSearchParams(location.search).has('fps')) {
  const el = document.createElement('div')
  el.style.cssText =
    'position:fixed;top:6px;left:6px;padding:2px 6px;font:12px monospace;background:#0008;color:#fff;border-radius:4px'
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

loadRoom(stage).catch((e) => console.error('room failed', e))
