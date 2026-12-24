// The sidebar header's clock: values that ease from wherever they are, painted by one frame loop that stops with them.

type Ease = (progress: number) => number

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  return (x) => {
    if (x <= 0 || x >= 1) {
      return x <= 0 ? 0 : 1
    }
    let low = 0
    let high = 1
    let t = x
    for (let i = 0; i < 24; i++) {
      const value = ((ax * t + bx) * t + cx) * t
      if (Math.abs(value - x) < 1e-5) {
        break
      }
      if (value < x) {
        low = t
      } else {
        high = t
      }
      t = (low + high) / 2
    }
    return ((ay * t + by) * t + cy) * t
  }
}

export const EASE = {
  /** The edge that leaves first. */
  lead: cubicBezier(0.5, 0, 0.2, 1),
  /** The edge that follows and lands with a spring. */
  trail: cubicBezier(0.34, 1.56, 0.64, 1),
  /** The favorites' following edge: the same worm, settling sooner. */
  softTrail: cubicBezier(0.3, 1.25, 0.5, 1),
  glide: cubicBezier(0.32, 0.72, 0, 1),
  out: cubicBezier(0.4, 0, 0.2, 1),
  squeeze: cubicBezier(0.4, 0, 0.6, 1),
  searchOpen: cubicBezier(0.32, 1.18, 0.5, 1),
  searchClose: cubicBezier(0.32, 1.1, 0.5, 1)
} as const

/** Every motion of the header under `prefers-reduced-motion`. */
export const REDUCED_MS = 140

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))
export const mix = (from: number, to: number, amount: number): number => from + (to - from) * amount

export class Tween {
  private from: number
  private start = 0
  private delay = 0
  private duration = 0
  private ease: Ease = EASE.out
  to: number

  constructor(value: number) {
    this.from = value
    this.to = value
  }

  set(value: number): void {
    this.from = value
    this.to = value
    this.duration = 0
  }

  at(now: number): number {
    if (this.duration === 0) {
      return this.to
    }
    const progress = (now - this.start - this.delay) / this.duration
    if (progress <= 0) {
      return this.from
    }
    return progress >= 1 ? this.to : this.from + (this.to - this.from) * this.ease(progress)
  }

  go(to: number, now: number, duration: number, ease: Ease, delay = 0): void {
    this.from = this.at(now)
    this.to = to
    this.start = now
    this.duration = duration
    this.ease = ease
    this.delay = delay
  }

  busy(now: number): boolean {
    return this.duration > 0 && now < this.start + this.delay + this.duration
  }
}

export type Edges = { left: Tween; right: Tween }

/** Sends both edges of a highlight to a new place, the one facing it first, so it stretches and catches up. */
export function moveEdges(
  edges: Edges,
  target: { left: number; right: number },
  now: number,
  timing: { leadMs: number; trailMs: number; trailDelayMs: number; trail: Ease },
  reduced: boolean,
  delay = 0
): void {
  const { left, right } = edges
  if (reduced) {
    left.go(target.left, now, REDUCED_MS, EASE.out, delay)
    right.go(target.right, now, REDUCED_MS, EASE.out, delay)
    return
  }
  const forward = target.left + target.right >= left.at(now) + right.at(now)
  const [lead, trail] = forward ? [right, left] : [left, right]
  lead.go(forward ? target.right : target.left, now, timing.leadMs, EASE.lead, delay)
  trail.go(
    forward ? target.left : target.right,
    now,
    timing.trailMs,
    timing.trail,
    delay + timing.trailDelayMs
  )
}

type RubberKey = readonly [ms: number, scaleX: number, scaleY: number, ease: Ease]
const RUBBER: Record<'open' | 'close', readonly RubberKey[]> = {
  open: [
    [0, 1, 1, EASE.out],
    [90, 1.025, 0.94, EASE.squeeze],
    [250, 0.996, 1.025, EASE.trail],
    [480, 1, 1, EASE.out]
  ],
  close: [
    [0, 1, 1, EASE.out],
    [80, 1.012, 0.96, EASE.squeeze],
    [220, 0.998, 1.015, EASE.trail],
    [400, 1, 1, EASE.out]
  ]
}

/** The search field's squash and stretch, `elapsed` ms after it opened or closed. */
export function rubberScale(kind: 'open' | 'close', elapsed: number): [x: number, y: number] {
  const keys = RUBBER[kind]
  const next = keys.findIndex(([ms]) => elapsed < ms)
  if (next <= 0) {
    return [1, 1]
  }
  const from = keys[next - 1]!
  const to = keys[next]!
  const progress = to[3]((elapsed - from[0]) / (to[0] - from[0]))
  return [mix(from[1], to[1], progress), mix(from[2], to[2], progress)]
}

/** Runs `paint` once per frame while `busy`, and never otherwise. */
export class FrameLoop {
  private frame: number | null = null

  constructor(
    private readonly paint: (now: number) => void,
    private readonly busy: (now: number) => boolean
  ) {}

  kick(): void {
    this.frame ??= requestAnimationFrame(this.step)
  }

  stop(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }
  }

  private readonly step = (): void => {
    this.frame = null
    // The clock the tweens start on; a frame's own timestamp can predate the click that began them.
    const now = performance.now()
    this.paint(now)
    if (this.busy(now)) {
      this.kick()
    }
  }
}
