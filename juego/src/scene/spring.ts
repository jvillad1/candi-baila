// Damped spring used by the hair locks and the skirt flare (pure, unit-tested).
export interface Spring {
  x: number
  v: number
}

export interface SpringParams {
  k: number
  damping: number
  target?: number
  /** extra acceleration, e.g. minus the parent's acceleration (inertia) */
  force?: number
}

const MAX_SUBSTEP = 1 / 120

/** Advance the spring in place (semi-implicit Euler, substepped so long frames stay stable). */
export function springStep(s: Spring, dt: number, p: SpringParams): void {
  if (!(dt > 0)) return
  const target = p.target ?? 0
  const force = p.force ?? 0
  const n = Math.ceil(dt / MAX_SUBSTEP)
  const h = dt / n
  for (let i = 0; i < n; i++) {
    const a = -p.k * (s.x - target) - p.damping * s.v + force
    s.v += a * h
    s.x += s.v * h
  }
}
