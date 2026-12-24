// Closed-form springs: a value is a pure function of its last retarget and the clock, so frames can
// drop or stop without changing where it lands.

export type SpringMotion = { stiffness: number; damping: number } | { fadeMs: number }

/** Critically damped: no overshoot. */
export const critical = (stiffness: number): SpringMotion => ({
  stiffness,
  damping: 2 * Math.sqrt(stiffness)
})

export class TimelineSpring {
  private from: number
  private velocity = 0
  private to: number
  private startedAt = 0
  private motion: SpringMotion = critical(400)

  constructor(
    value: number,
    /** Closer than this to its target, in the value's own units, it has settled. */
    private readonly epsilon = 0.001
  ) {
    this.from = value
    this.to = value
  }

  get target(): number {
    return this.to
  }

  private state(now: number): [value: number, velocity: number] {
    const elapsed = (now - this.startedAt) / 1000
    if (elapsed <= 0) {
      return [this.from, this.velocity]
    }
    const distance = this.from - this.to
    if ('fadeMs' in this.motion) {
      const progress = Math.min(1, (elapsed * 1000) / this.motion.fadeMs)
      return [this.to + distance * (1 - progress), 0]
    }
    const { stiffness, damping } = this.motion
    const frequency = Math.sqrt(stiffness)
    const ratio = damping / (2 * frequency)
    if (ratio < 0.999) {
      const damped = frequency * Math.sqrt(1 - ratio * ratio)
      const decay = Math.exp(-ratio * frequency * elapsed)
      const sine = (this.velocity + ratio * frequency * distance) / damped
      const cos = Math.cos(damped * elapsed)
      const sin = Math.sin(damped * elapsed)
      return [
        this.to + decay * (distance * cos + sine * sin),
        decay *
          (-ratio * frequency * (distance * cos + sine * sin) +
            damped * (sine * cos - distance * sin))
      ]
    }
    const decay = Math.exp(-frequency * elapsed)
    const slope = this.velocity + frequency * distance
    return [
      this.to + (distance + slope * elapsed) * decay,
      (slope - frequency * (distance + slope * elapsed)) * decay
    ]
  }

  at(now: number): number {
    return this.busy(now) ? this.state(now)[0] : this.to
  }

  /** Retargets from wherever the value is now, keeping its speed. */
  go(to: number, now: number, motion: SpringMotion): void {
    if (to === this.to && !this.busy(now)) {
      return
    }
    const [value, velocity] = this.state(now)
    this.from = value
    this.velocity = 'fadeMs' in motion ? 0 : velocity
    this.to = to
    this.startedAt = now
    this.motion = motion
  }

  set(value: number): void {
    this.from = value
    this.to = value
    this.velocity = 0
  }

  /** Moves the value and its target together, for a list that gained rows at its start. */
  shift(by: number): void {
    this.from += by
    this.to += by
  }

  busy(now: number): boolean {
    if (this.from === this.to && this.velocity === 0) {
      return false
    }
    const [value, velocity] = this.state(now)
    if (Math.abs(value - this.to) > this.epsilon || Math.abs(velocity) > this.epsilon * 8) {
      return true
    }
    this.set(this.to)
    return false
  }
}
