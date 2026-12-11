import { TRAIN_LEN, type Train } from './train'

export type Layers = { drum: boolean; shk: boolean; bass: boolean; lead: boolean }
export type SaveV1 = {
  v: 1
  train: Train
  rhythm: number
  layers: Layers
  speed: 0 | 1 | 2
  dress: 0 | 1 | 2 | 3
  hora: 0 | 1 | 2
  yt?: { id: string; bpm: number; off: number }
}

const KEY = 'candi-baila-v1'
const DEMO_KEY = 'candi-demo'
const MAX_STEP = 7
const MAX_RHYTHM = 3 // Puya, Cumbia, Fiesta, Suave

export function defaultSave(): SaveV1 {
  return {
    v: 1,
    train: Array(TRAIN_LEN).fill(null),
    rhythm: 1,
    layers: { drum: true, shk: true, bass: true, lead: true },
    speed: 1,
    dress: 0,
    hora: 0,
  }
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isInt = (x: unknown, lo: number, hi: number): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi

function readJson(storage: Pick<Storage, 'getItem'>, key: string): unknown {
  try {
    const raw = storage.getItem(key)
    return raw == null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function parseTrain(x: unknown, def: Train): Train {
  if (!Array.isArray(x)) return def
  const out: Train = Array(TRAIN_LEN).fill(null)
  for (let i = 0; i < TRAIN_LEN; i++) {
    const s = x[i]
    out[i] = isInt(s, 0, MAX_STEP) ? s : null
  }
  return out
}

function parseYt(x: unknown): SaveV1['yt'] {
  if (!isObj(x)) return undefined
  const { id, bpm, off } = x
  if (typeof id !== 'string' || !id) return undefined
  if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm <= 0) return undefined
  if (typeof off !== 'number' || !Number.isFinite(off)) return undefined
  return { id, bpm, off }
}

/** Reads the v1 save, or migrates the demo's `candi-demo`. Each field is validated on its own. */
export function loadSave(storage: Pick<Storage, 'getItem'>): SaveV1 {
  const d = defaultSave()
  let src = readJson(storage, KEY)
  if (!isObj(src)) src = readJson(storage, DEMO_KEY)
  if (!isObj(src)) return d

  const layers = { ...d.layers }
  if (isObj(src.layers)) {
    for (const k of ['drum', 'shk', 'bass', 'lead'] as const) {
      const b = src.layers[k]
      if (typeof b === 'boolean') layers[k] = b
    }
  }
  const out: SaveV1 = {
    v: 1,
    train: parseTrain(src.train, d.train),
    rhythm: isInt(src.rhythm, 0, MAX_RHYTHM) ? src.rhythm : d.rhythm,
    layers,
    speed: isInt(src.speed, 0, 2) ? (src.speed as 0 | 1 | 2) : d.speed,
    dress: isInt(src.dress, 0, 3) ? (src.dress as 0 | 1 | 2 | 3) : d.dress,
    hora: isInt(src.hora, 0, 2) ? (src.hora as 0 | 1 | 2) : d.hora,
  }
  const yt = parseYt(src.yt)
  if (yt) out.yt = yt
  return out
}

export function writeSave(storage: Pick<Storage, 'setItem'>, s: SaveV1): void {
  try {
    storage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage full or blocked: ignore */
  }
}
