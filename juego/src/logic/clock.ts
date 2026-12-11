/** Maps audio time (seconds) to a position in sixteenth-note steps. */
export class MusicClock {
  private anchorTime = 0
  private anchorStep = 0

  constructor(private bpm: number, private speed: number) {}

  /** Duration of one sixteenth step, in seconds. */
  stepDur(): number {
    return 60 / (this.bpm * this.speed) / 4
  }

  position(t: number): number {
    return this.anchorStep + (t - this.anchorTime) / this.stepDur()
  }

  stepTime(n: number): number {
    return this.anchorTime + (n - this.anchorStep) * this.stepDur()
  }

  start(t: number, fromStep: number): void {
    this.anchorTime = t
    this.anchorStep = fromStep
  }

  /** Change tempo/speed, re-anchoring at t so the position does not jump. */
  retime(t: number, bpm: number, speed: number): void {
    const p = this.position(t)
    this.bpm = bpm
    this.speed = speed
    this.anchorTime = t
    this.anchorStep = p
  }
}
