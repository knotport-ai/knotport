// The damped spring behind every part of a burst's motion.

export type SpringSpec = { stiffness: number; damping: number }

/** Critically damped, so a height driven by it can never bounce back. */
export const BURST_SPRING: SpringSpec = { stiffness: 300, damping: 34.6 }
/** Only for the count badge, which takes no room in the transcript. */
export const BADGE_SPRING: SpringSpec = { stiffness: 380, damping: 28 }

const SUBSTEP = 1 / 480

export class BurstSpring {
  velocity = 0
  target: number
  delay = 0

  constructor(
    public value: number,
    public tolerance = 0.003,
    private readonly spec: SpringSpec = BURST_SPRING
  ) {
    this.target = value
  }

  to(target: number, delay = 0): void {
    this.target = target
    this.delay = delay
  }

  step(seconds: number): void {
    const waited = Math.min(this.delay, seconds)
    this.delay -= waited
    for (let left = seconds - waited; left > 1e-9; left -= SUBSTEP) {
      const dt = Math.min(SUBSTEP, left)
      this.velocity +=
        (this.spec.stiffness * (this.target - this.value) - this.spec.damping * this.velocity) * dt
      this.value += this.velocity * dt
    }
  }

  get settled(): boolean {
    return (
      this.delay <= 0 &&
      Math.abs(this.target - this.value) < this.tolerance &&
      Math.abs(this.velocity) < this.tolerance * 12
    )
  }

  snap(): void {
    this.value = this.target
    this.velocity = 0
    this.delay = 0
  }
}

export const lerp = (from: number, to: number, progress: number): number =>
  from + (to - from) * progress
export const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))
export function smoothstep(from: number, to: number, value: number): number {
  const progress = clamp01((value - from) / (to - from))
  return progress * progress * (3 - 2 * progress)
}
