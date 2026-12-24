// Burn and Plume's shared machinery: an ignition-distance map over the card's own pixels, the glow
// and bloom buffers it lights, and the flame tongues both effects draw.
import { clamp, context2d, makeCanvas, makeNoise, type Noise } from './exit-math'
import { fireSprites, flameBufferAtLeast } from './exit-sprites'
import { ExitFx, type ExitFxInit } from './exit-fx-base'

/** CSS px between samples of an effect's ignition field. */
const GRID_PX = 2

export type Flame = {
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  seed: number
  hs?: number
  plume?: boolean
}

/** Ignition distance at a point of the card (CSS px from its top left). */
type IgnitionField = (lx: number, ly: number, noise: Noise) => number

/** Shared machinery for Burn and Plume: an ignition-distance map over the card's own pixels. */
export abstract class PixelFx extends ExitFx {
  protected W = 0
  protected H = 0
  protected T = new Float32Array(0)
  protected src: Uint8ClampedArray
  protected mn = 0
  protected F0 = 0
  protected F1 = 0
  private binW = 0.5
  private nbins = 0
  private bstart = new Int32Array(0)
  private bidx = new Int32Array(0)
  protected out!: HTMLCanvasElement
  protected octx!: CanvasRenderingContext2D
  protected oimg!: ImageData
  protected glowC!: HTMLCanvasElement
  protected gctx!: CanvasRenderingContext2D
  protected gimg!: ImageData
  private pad = 0
  private bloomC!: HTMLCanvasElement
  private bctx!: CanvasRenderingContext2D

  private field: IgnitionField | null = null

  constructor(init: ExitFxInit) {
    super(init)
    this.src = init.snapshot.pixels
  }

  /**
   * The ignition map is built on the first animation frame, not in the click's task. Until then
   * nothing has caught, so the card is drawn as its snapshot (see `fieldBuilt`).
   */
  protected deferField(fn: IgnitionField): void {
    this.field = fn
  }

  protected ensureField(): void {
    if (this.field) {
      const fn = this.field
      this.field = null
      this.buildT(fn)
    }
  }

  protected get fieldBuilt(): boolean {
    return this.field === null
  }

  /** The first frame, before the map exists: the card as it was, with its shadow. */
  protected drawUnlit(ctx: CanvasRenderingContext2D): void {
    this.drawShadow(ctx, 1)
    ctx.drawImage(this.bmp, this.x, this.y, this.w, this.h)
  }

  private buildT(fn: IgnitionField): void {
    const S = this.S
    const W = (this.W = this.bmp.width)
    const H = (this.H = this.bmp.height)
    const noise = makeNoise(this.seed)
    // The field is smooth at this scale, so it is sampled every GRID_PX and interpolated: the noise,
    // not the pixel loop, is what costs time in the click's task.
    const gw = Math.ceil(this.w / GRID_PX) + 3
    const gh = Math.ceil(this.h / GRID_PX) + 3
    const grid = new Float32Array(gw * gh)
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        grid[gy * gw + gx] = fn(gx * GRID_PX, gy * GRID_PX, noise)
      }
    }
    // Column terms are the same on every row; locals keep the hot loops free of property reads.
    const x0s = new Int32Array(W)
    const fxs = new Float32Array(W)
    for (let px = 0; px < W; px++) {
      const lx = (px + 0.5) / S / GRID_PX
      x0s[px] = lx | 0
      fxs[px] = lx - (lx | 0)
    }
    const src = this.src
    const T = (this.T = new Float32Array(W * H))
    let mn = 1e9
    let mx = -1e9
    let opaque = 0
    for (let py = 0; py < H; py++) {
      const ly = (py + 0.5) / S / GRID_PX
      const y0 = ly | 0
      const fy = ly - y0
      const r0 = y0 * gw
      const r1 = r0 + gw
      let i = py * W
      for (let px = 0; px < W; px++, i++) {
        const x0 = x0s[px]
        const fx = fxs[px]
        const top = grid[r0 + x0] + (grid[r0 + x0 + 1] - grid[r0 + x0]) * fx
        const bottom = grid[r1 + x0] + (grid[r1 + x0 + 1] - grid[r1 + x0]) * fx
        const v = top + (bottom - top) * fy
        T[i] = v
        if (src[i * 4 + 3] > 8) {
          opaque++
          if (v < mn) {
            mn = v
          }
          if (v > mx) {
            mx = v
          }
        }
      }
    }
    if (mn > mx) {
      mn = 0
      mx = 1
    }
    this.mn = mn
    this.F0 = mn - 3
    this.F1 = mx + 3
    // Bucket the opaque pixels by ignition distance so the front can be sampled in O(1).
    const binW = this.binW
    const nb = (this.nbins = Math.ceil((mx - mn) / binW) + 2)
    const bins = new Int32Array(opaque)
    const start = new Int32Array(nb + 1)
    for (let i = 0, k = 0; i < T.length; i++) {
      if (src[i * 4 + 3] > 8) {
        const bin = ((T[i] - mn) / binW) | 0
        bins[k++] = bin
        start[bin + 1]++
      }
    }
    for (let b = 0; b < nb; b++) {
      start[b + 1] += start[b]
    }
    const fill = start.slice()
    const idx = new Int32Array(opaque)
    for (let i = 0, k = 0; i < T.length; i++) {
      if (src[i * 4 + 3] > 8) {
        idx[fill[bins[k++]]++] = i
      }
    }
    this.bstart = start
    this.bidx = idx
    this.out = makeCanvas(W, H)
    this.octx = context2d(this.out)
    this.oimg = this.octx.createImageData(W, H)
    this.glowC = makeCanvas(W, H)
    this.gctx = context2d(this.glowC)
    this.gimg = this.gctx.createImageData(W, H)
    this.pad = Math.ceil(12 * S)
    this.bloomC = makeCanvas(W + this.pad * 2, H + this.pad * 2)
    this.bctx = context2d(this.bloomC)
  }

  /** A random opaque pixel whose ignition distance lies in [a, b], or -1. */
  protected sampleT(a: number, b: number): number {
    const nb = this.nbins
    const b0 = clamp(Math.floor((a - this.mn) / this.binW), 0, nb - 1)
    const b1 = clamp(Math.floor((b - this.mn) / this.binW), 0, nb - 1)
    const s = this.bstart[b0]
    const e = this.bstart[b1 + 1]
    if (e <= s) {
      return -1
    }
    return this.bidx[s + Math.floor(this.rand() * (e - s))]
  }

  protected pixToStage(i: number): { x: number; y: number; px: number; py: number } {
    const px = i % this.W
    const py = (i / this.W) | 0
    return { x: this.x + (px + 0.5) / this.S, y: this.y + (py + 0.5) / this.S, px, py }
  }

  protected drawBloom(ctx: CanvasRenderingContext2D, intensity: number): void {
    if (intensity <= 0.01) {
      return
    }
    const b = this.bctx
    const pad = this.pad
    b.clearRect(0, 0, this.bloomC.width, this.bloomC.height)
    b.filter = `blur(${(4.5 * this.S).toFixed(2)}px)`
    b.drawImage(this.glowC, pad, pad)
    b.filter = 'none'
    ctx.save()
    ctx.globalCompositeOperation = this.dark ? 'lighter' : 'source-over'
    ctx.globalAlpha = clamp(this.dark ? intensity * 1.1 : intensity * 0.75)
    ctx.drawImage(
      this.bloomC,
      this.x - pad / this.S,
      this.y - pad / this.S,
      this.bloomC.width / this.S,
      this.bloomC.height / this.S
    )
    if (this.dark) {
      ctx.globalAlpha = clamp(intensity * 0.55)
      ctx.drawImage(this.glowC, this.x, this.y, this.w, this.h)
    }
    ctx.restore()
  }

  protected tongue(f: Flame, k: number, stretch: number): { s: number; st: number; a: number } {
    if (f.plume) {
      const swell = clamp(k / 0.1)
      return {
        s: f.size * (1 - 0.42 * k),
        st: stretch * (1 + 0.7 * k),
        a: swell * swell * (3 - 2 * swell) * (1 - k) ** 0.95
      }
    }
    return { s: f.size * (1 - 0.6 * k), st: stretch, a: (1 - k) ** 1.15 }
  }

  protected drawFlames(
    ctx: CanvasRenderingContext2D,
    list: readonly Flame[],
    stretch: number
  ): void {
    if (!list.length) {
      return
    }
    if (!this.dark) {
      this.drawFlamesLight(ctx, list, stretch)
      return
    }
    const sprites = fireSprites()
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const f of list) {
      const k = f.age / f.life
      const { s, st, a } = this.tongue(f, k, stretch)
      const sprite = k < 0.28 ? sprites.hot : k < 0.62 ? sprites.mid : sprites.cool
      ctx.globalAlpha = clamp(a * 0.85)
      ctx.drawImage(sprite, f.x - s / 2, f.y - s * st * 0.72, s, s * st)
    }
    ctx.restore()
  }

  // On a light page additive light has nothing to add to, so the tongues are summed off-screen
  // (they merge into one body of flame) and the result is laid over the page.
  private drawFlamesLight(
    ctx: CanvasRenderingContext2D,
    list: readonly Flame[],
    stretch: number
  ): void {
    let x0 = 1e9
    let y0 = 1e9
    let x1 = -1e9
    let y1 = -1e9
    for (const f of list) {
      const { s: s0, st } = this.tongue(f, f.age / f.life, stretch)
      const s = s0 * 1.3
      x0 = Math.min(x0, f.x - s / 2)
      x1 = Math.max(x1, f.x + s / 2)
      y0 = Math.min(y0, f.y - s * st * 0.72)
      y1 = Math.max(y1, f.y + s * st * 0.28)
    }
    x0 = Math.floor(x0 - 2)
    y0 = Math.floor(y0 - 2)
    const S = this.S
    const W = Math.ceil((x1 + 2 - x0) * S)
    const H = Math.ceil((y1 + 2 - y0) * S)
    if (W <= 0 || H <= 0) {
      return
    }
    const buffer = flameBufferAtLeast(W, H)
    const b = context2d(buffer)
    const sprites = fireSprites()
    b.setTransform(1, 0, 0, 1, 0, 0)
    b.globalAlpha = 1
    b.globalCompositeOperation = 'source-over'
    b.clearRect(0, 0, W, H)
    b.setTransform(S, 0, 0, S, -x0 * S, -y0 * S)
    b.globalCompositeOperation = 'lighter'
    for (const f of list) {
      const k = f.age / f.life
      const { s: s0, st, a } = this.tongue(f, k, stretch)
      // Burn's tongues are small; on white they need a little more body.
      const s = f.plume ? s0 : s0 * 1.3
      b.globalAlpha = clamp(a * (f.plume ? 0.85 : 1))
      const sprite = k < 0.28 ? sprites.hotA : k < 0.62 ? sprites.midA : sprites.coolA
      b.drawImage(sprite, f.x - s / 2, f.y - s * st * 0.72, s, s * st)
    }
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(buffer, 0, 0, W, H, x0, y0, W / S, H / S)
    ctx.restore()
  }
}
