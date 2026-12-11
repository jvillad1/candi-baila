// Frame-time governor: pure logic, the stage applies the returned action.
export type QualityAction = 'lowerPixelRatio' | 'disableShadows' | null

export interface QualityOptions {
  windowSeconds?: number
  minFps?: number
  /** false when the pixel ratio is already 1, so that step is skipped */
  canLowerPixelRatio?: boolean
}

export class QualityGovernor {
  private samples: number[] = []
  private total = 0
  private step: 0 | 1 | 2
  private readonly windowSeconds: number
  private readonly minFps: number

  constructor(opts: QualityOptions = {}) {
    this.windowSeconds = opts.windowSeconds ?? 3
    this.minFps = opts.minFps ?? 30
    this.step = opts.canLowerPixelRatio === false ? 1 : 0
  }

  /** Feed one frame duration (seconds); returns the degradation to apply, if any. */
  push(dt: number): QualityAction {
    if (this.step === 2) return null
    // Ignore stalls (hidden tab, first load) so they don't trigger a downgrade.
    if (!(dt > 0) || dt > 0.5) return null
    this.samples.push(dt)
    this.total += dt
    if (this.total < this.windowSeconds) return null
    const fps = this.samples.length / this.total
    this.samples = []
    this.total = 0
    if (fps >= this.minFps) return null
    const action: QualityAction = this.step === 0 ? 'lowerPixelRatio' : 'disableShadows'
    this.step = this.step === 0 ? 1 : 2
    return action
  }
}
