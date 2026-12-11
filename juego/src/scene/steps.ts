// The 8 dance steps of the train (same order, names and colours as the demo).

export type StepSource =
  | { kind: 'ual'; clip: string }
  | { kind: 'bvh'; file: string }
  | { kind: 'keyed'; clip: string }

export interface StepDef {
  name: string
  color: string
  src: StepSource
  /** how many beats one loop of the clip lasts (4 = one bar) */
  beats: number
  sound?: 'palmas' | 'zapateo'
}

export const STEPS: StepDef[] = [
  { name: 'Salto', color: '#ff8a3d', src: { kind: 'keyed', clip: 'salto' }, beats: 4 },
  { name: 'Vuelta', color: '#b98bff', src: { kind: 'bvh', file: 'vuelta.bvh' }, beats: 4 },
  { name: 'Meneo', color: '#2ed3c6', src: { kind: 'bvh', file: 'meneo.bvh' }, beats: 4 },
  { name: 'Palmas', color: '#ffd23f', src: { kind: 'keyed', clip: 'palmas' }, beats: 4, sound: 'palmas' },
  { name: 'Zapateo', color: '#ff6b7d', src: { kind: 'keyed', clip: 'zapateo' }, beats: 4, sound: 'zapateo' },
  { name: 'Manos arriba', color: '#58b0ff', src: { kind: 'keyed', clip: 'manos' }, beats: 4 },
  { name: 'Abajo', color: '#86de5a', src: { kind: 'keyed', clip: 'abajo' }, beats: 4 },
  { name: 'Lado a lado', color: '#ff8fd0', src: { kind: 'bvh', file: 'lado.bvh' }, beats: 4 },
]

/** Playback speed that makes a clip of `clipSeconds` last `beats` beats of a bar of `barSeconds`. */
export function timeScaleFor(clipSeconds: number, beats: number, barSeconds: number): number {
  return clipSeconds / ((beats * barSeconds) / 4)
}
