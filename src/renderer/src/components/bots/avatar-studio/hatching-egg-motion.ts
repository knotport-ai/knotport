// An egg that cracks open on two peeking eyes: New bot's mark. Each step gives the four attributes that
// change, so the icon is drawn without a render per frame.

const { PI, max, min, sin } = Math
const clamp = (value: number, low: number, high: number): number => max(low, min(high, value))
const fixed = (value: number): string => value.toFixed(2)

/** Seconds of wobble before the shell gives, and until the newcomer first looks around. */
const CRACK_AT = 0.36
const WOBBLE_FOR = 0.42
const LOOK_AT = 1
const LOOK_EVERY = 2.2
const STEP = 1 / 120

export type HatchingEggFrame = { shell: string; lid: string; eyes: string }

export class HatchingEggMotion {
  private open = 0
  private speed = 0
  private since = 9
  private hatched = false
  private look = 0

  hatch(on: boolean): void {
    if (on && !this.hatched) {
      this.since = 0
    }
    this.hatched = on
  }

  /** Straight to one end, for reduced motion. */
  settle(on: boolean): void {
    this.hatched = on
    this.open = on ? 1 : 0
    this.speed = 0
    this.look = 0
    this.since = 9
  }

  /** Closed again and still: nothing more to draw until it hatches. */
  get resting(): boolean {
    return !this.hatched && Math.abs(this.open) < 0.002 && Math.abs(this.speed) < 0.02
  }

  advance(milliseconds: number): void {
    // A window that was hidden comes back with one long frame, not a leap.
    let left = min(milliseconds, 64) / 1000
    while (left > 1e-6) {
      const step = min(left, STEP)
      this.since += step
      const goal = this.hatched && this.since > CRACK_AT ? 1 : 0
      this.speed += ((goal - this.open) * (goal ? 230 : 190) - this.speed * (goal ? 17 : 27)) * step
      this.open += this.speed * step
      const looking = (this.since - LOOK_AT) % LOOK_EVERY
      const side =
        !this.hatched || this.since < LOOK_AT ? 0 : looking < 0.5 ? -1 : looking < 1.05 ? 1 : 0
      this.look += (side - this.look) * min(1, step * 16)
      left -= step
    }
  }

  frame(): HatchingEggFrame {
    const wobble =
      this.hatched && this.since < WOBBLE_FOR
        ? sin((this.since / WOBBLE_FOR) * PI * 4) * 8 * (1 - this.since / 0.6)
        : 0
    const open = max(0, this.open)
    const out = clamp((open - 0.45) / 0.5, 0, 1)
    const shut = this.hatched && this.since > 1.5 && this.since % LOOK_EVERY < 0.13
    const halfWidth = 0.95 * out
    const halfHeight = max(halfWidth * 0.4, 1.35 * out * (shut ? 0.25 : 1))
    const cap = min(halfWidth, halfHeight)
    const eye = (x: number): string =>
      `M${fixed(x - halfWidth)} ${fixed(9.9 - halfHeight + cap)}a${fixed(halfWidth)} ${fixed(cap)} 0 0 1 ${fixed(2 * halfWidth)} 0v${fixed(2 * (halfHeight - cap))}a${fixed(halfWidth)} ${fixed(cap)} 0 0 1 ${fixed(-2 * halfWidth)} 0Z`
    return {
      shell: `translate(0 ${fixed(open * 2)}) rotate(${fixed(wobble)} 12 21)`,
      lid: `translate(${fixed(open * 0.3)} ${fixed(-open * 7)}) rotate(${fixed(open * 6)} 12 9)`,
      eyes: out < 0.05 ? '' : eye(9.4 + this.look) + eye(14.6 + this.look)
    }
  }
}
