/** Rows a jump mounted keep measuring for a moment. */
const LANDING_SETTLE_MS = 500

/** After a jump, scrolling that is the transcript settling rather than the reader moving on. */
export class TimelineLandingHold {
  private hold: { until: number; top: number } | null = null

  land(top: number, now: number): void {
    this.hold = { until: now + LANDING_SETTLE_MS, top }
  }

  /** The jump's message is still being paged in. */
  waitForHistory(top: number): void {
    this.hold = { until: Number.POSITIVE_INFINITY, top }
  }

  get waiting(): boolean {
    return this.hold?.until === Number.POSITIVE_INFINITY
  }

  release(): void {
    this.hold = null
  }

  /** Whether a scroll to here says nothing about the reader. */
  absorbs(top: number, now: number): boolean {
    if (!this.hold) {
      return false
    }
    if (now < this.hold.until) {
      this.hold.top = top
      return true
    }
    if (Math.abs(top - this.hold.top) <= 2) {
      return true
    }
    this.hold = null
    return false
  }
}
