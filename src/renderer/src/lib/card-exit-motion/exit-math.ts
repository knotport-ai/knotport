// Small numeric pieces the exit effects share: easing, a seeded generator, value noise and springs.

export const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v)
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3
export const easeInCubic = (t: number): number => t * t * t
export const easeInOutSine = (t: number): number => -(Math.cos(Math.PI * t) - 1) / 2
export const easeOutQuad = (t: number): number => 1 - (1 - t) * (1 - t)
export const easeInQuad = (t: number): number => t * t

export type Rng = (() => number) & { range: (lo: number, hi: number) => number }

/** mulberry32: the same seed draws the same sequence, so one card always burns the same way. */
export function rng(seed: number): Rng {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return Object.assign(next, { range: (lo: number, hi: number) => lo + (hi - lo) * next() })
}

export function hashString(value: string): number {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) {
    h = Math.imul(h ^ value.charCodeAt(i), 16777619)
  }
  return h >>> 0
}

export type Noise = {
  at: (x: number, y: number) => number
  fbm: (x: number, y: number, octaves?: number) => number
}

/** Value noise on a 256-cell lattice with quintic fade, plus fractal sums of it. */
export function makeNoise(seed: number): Noise {
  const r = rng(seed)
  const perm = new Uint8Array(512)
  const vals = new Float32Array(256)
  const p = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    const swap = p[i]
    p[i] = p[j]
    p[j] = swap
  }
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255]
  }
  for (let i = 0; i < 256; i++) {
    vals[i] = r()
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  const at = (x: number, y: number): number => {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const X = xi & 255
    const Y = yi & 255
    const a = vals[perm[perm[X] + Y]]
    const b = vals[perm[perm[X + 1] + Y]]
    const c = vals[perm[perm[X] + Y + 1]]
    const d = vals[perm[perm[X + 1] + Y + 1]]
    const u = fade(x - xi)
    const v = fade(y - yi)
    return lerp(lerp(a, b, u), lerp(c, d, u), v)
  }
  const fbm = (x: number, y: number, octaves = 4): number => {
    let sum = 0
    let amp = 0.5
    let freq = 1
    let norm = 0
    for (let i = 0; i < octaves; i++) {
      sum += amp * at(x * freq, y * freq)
      norm += amp
      amp *= 0.5
      freq *= 2.03
    }
    return sum / norm
  }
  return { at, fbm }
}

export type SpringConfig = { freq: number; zeta: number }
export type SpringCoefficients = { k: number; c: number }

export function springCoefficients(cfg: SpringConfig): SpringCoefficients {
  const w = 2 * Math.PI * cfg.freq
  return { k: w * w, c: 2 * cfg.zeta * w }
}

/** One damped spring toward `target`, sub-stepped so a long frame stays stable. */
export function stepSpring(
  state: { value: number; velocity: number },
  target: number,
  spring: SpringCoefficients,
  dt: number
): void {
  const steps = 4
  const h = dt / steps
  for (let i = 0; i < steps; i++) {
    const accel = -spring.k * (state.value - target) - spring.c * state.velocity
    state.velocity += accel * h
    state.value += state.velocity * h
  }
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

export function makeCanvas(w: number, h: number, readable = false): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  if (readable) {
    // A CPU-backed canvas: reading its pixels never waits on a GPU readback.
    canvas.getContext('2d', { willReadFrequently: true })
  }
  return canvas
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('2D canvas unavailable')
  }
  return ctx
}

/** The alpha of a computed CSS colour: `rgba(…, a)`, `oklch(… / a)` or `color(srgb … / a)`. */
export function colorAlpha(color: string): number {
  if (!color || color === 'transparent') {
    return 0
  }
  const slash = color.match(/\/\s*([\d.]+)(%?)\s*\)$/)
  if (slash) {
    return slash[2] ? Number.parseFloat(slash[1]) / 100 : Number.parseFloat(slash[1])
  }
  const rgba = color.match(/^rgba\((?:[^,]+,){3}\s*([\d.]+)\s*\)$/)
  return rgba ? Number.parseFloat(rgba[1]) : 1
}
