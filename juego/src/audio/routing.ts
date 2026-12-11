import type { HitEvent } from '../music/patterns'

export type PlayFn = (inst: string, key: string | number, t: number, vel: number) => void

/** Route a sampled (non-lead) hit event to a play call. Lead is handled by the engine. */
export function routeHit(e: HitEvent, t: number, vel: number, play: PlayFn): void {
  if (e.inst === 'lead') return
  play(e.inst, 'art' in e ? e.art : e.midi, t, vel)
}
