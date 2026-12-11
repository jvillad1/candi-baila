import { loadDoll } from './scene/doll'
import { loadRoom } from './scene/room'
import { createStage } from './scene/stage'

const canvas = document.createElement('canvas')
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block'
document.body.style.margin = '0'
document.getElementById('app')!.appendChild(canvas)

const stage = createStage(canvas)

const params = new URLSearchParams(location.search)

loadDoll(stage)
  .then(async (doll) => {
    if (params.get('ver') === 'bailes') await (await import('./scene/dance-debug')).danceDebug(stage, doll)
    stage.onFrame((dt) => doll.update(dt))
  })
  .catch((e) => console.error('doll failed', e))

if (params.has('fps')) {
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
