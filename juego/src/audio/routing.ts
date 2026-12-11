import type { HitEvent } from '../music/patterns'

export type PlayFn = (inst: string, key: string | number, t: number, vel: number, dur?: number) => void

/** Route a sampled (non-lead) hit event to a play call. Lead is handled by the engine. */
export function routeHit(e: HitEvent, t: number, vel: number, play: PlayFn, stepDur = 0): void {
  if (e.inst === 'lead') return
  // Bass is pitched: it needs a note-off (as in the 2D demo, 3.4 steps).
  play(e.inst, 'art' in e ? e.art : e.midi, t, vel, e.inst === 'bajo' && stepDur > 0 ? stepDur * 3.4 : undefined)
}
