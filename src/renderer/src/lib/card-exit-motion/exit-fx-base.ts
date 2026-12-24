// The frame every exit effect works in: the card's picture pinned where it was, a seeded generator,
// its neighbours, and the shadow the card cast.
import type { CardExitAction } from '../../../../shared/settings/card-exit-motion'
import type { CardSnapshot } from './card-snapshot'
import {
  clamp,
  context2d,
  easeOutCubic,
  makeCanvas,
  rng,
  roundRectPath,
  type Rng
} from './exit-math'

export type ExitRect = { x: number; y: number; w: number; h: number }

export type NeighborRole = 'above' | 'below' | 'side'

/** A card next to the one leaving, as the effect sees it. */
export type ExitNeighbor = {
  role: NeighborRole
  /** Where it shows this frame (CSS px). */
  rect: ExitRect
  radius: number
  /** Blocks' impact: a kick that the neighbour's nudge spring brings back. */
  kick: (vx: number, vy: number) => void
  /** Peel's tug: an offset the nudge spring follows. */
  tug: (x: number, y: number) => void
}

export type NeighborMods = {
  rims: { side: 'top' | 'bottom' | 'left' | 'right'; intensity: number }[]
  shimmer: number
  /** The haze is strongest at the neighbour's top edge (it sits below the fire). */
  shimmerTop: boolean
}

export type ExitBounds = { left: number; top: number; right: number; bottom: number }

export type ExitFxInit = {
  snapshot: CardSnapshot
  /** The card's rect when it left (CSS px, viewport). */
  rect: ExitRect
  /** Where the click landed, in the card's own coordinates. */
  origin: { x: number; y: number }
  action: CardExitAction
  dark: boolean
  seed: number
  neighbors: readonly ExitNeighbor[]
  /** Where particles can travel; Blocks bounce on its bottom edge and walls. */
  bounds: ExitBounds
}

export abstract class ExitFx {
  t = 0
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly S: number
  readonly snap: CardSnapshot
  readonly bmp: HTMLCanvasElement
  readonly origin: { x: number; y: number }
  readonly dark: boolean
  readonly rand: Rng
  readonly seed: number
  readonly action: CardExitAction
  readonly neighbors: readonly ExitNeighbor[]
  readonly bounds: ExitBounds
  abstract readonly total: number
  private shadowSprite: { canvas: HTMLCanvasElement; pad: number } | null = null

  constructor(init: ExitFxInit) {
    this.x = init.rect.x
    this.y = init.rect.y
    this.w = init.rect.w
    this.h = init.rect.h
    this.snap = init.snapshot
    this.S = init.snapshot.scale
    this.bmp = init.snapshot.canvas
    this.origin = init.origin
    this.dark = init.dark
    this.seed = init.seed
    this.rand = rng(init.seed)
    this.action = init.action
    this.neighbors = init.neighbors
    this.bounds = init.bounds
  }

  step(dt: number): void {
    this.t += dt * 1000
    this.update(dt)
  }

  finished(): boolean {
    return this.t >= this.total && this.particlesDone()
  }

  protected particlesDone(): boolean {
    return true
  }

  protected update(_dt: number): void {}
  drawUnder(_ctx: CanvasRenderingContext2D): void {}
  abstract drawMain(ctx: CanvasRenderingContext2D): void
  drawOver(_ctx: CanvasRenderingContext2D): void {}
  affect(_neighbor: ExitNeighbor, _mods: NeighborMods): void {}
  /** The exit ended early (another took its place, or the window hid): settle what it moved. */
  dispose(): void {}

  /** The card's own shadow, fading as the card goes. Rows without one draw nothing. */
  protected drawShadow(ctx: CanvasRenderingContext2D, alpha: number): void {
    if (alpha <= 0.01 || this.snap.shadows.length === 0) {
      return
    }
    if (!this.shadowSprite) {
      const pad = 44
      const S = this.S
      const canvas = makeCanvas((this.w + pad * 2) * S, (this.h + pad * 2) * S)
      const c = context2d(canvas)
      c.scale(S, S)
      for (const s of this.snap.shadows) {
        c.save()
        c.shadowColor = s.color
        c.shadowBlur = s.blur * S
        c.shadowOffsetX = s.x * S
        c.shadowOffsetY = s.y * S
        roundRectPath(
          c,
          pad - s.spread,
          pad - s.spread,
          this.w + s.spread * 2,
          this.h + s.spread * 2,
          this.snap.radius
        )
        c.fillStyle = '#000'
        c.fill()
        c.restore()
      }
      c.globalCompositeOperation = 'destination-out'
      roundRectPath(c, pad, pad, this.w, this.h, this.snap.radius)
      c.fill()
      this.shadowSprite = { canvas, pad }
    }
    const { canvas, pad } = this.shadowSprite
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.drawImage(canvas, this.x - pad, this.y - pad, this.w + pad * 2, this.h + pad * 2)
    ctx.restore()
  }
}

/**
 * Reduced motion and Off: the card fades out over 120 ms, shrinking to 98 %. A wide row only fades,
 * since 2 % of a page-wide row is a visible zoom.
 */
export class FadeFx extends ExitFx {
  readonly total: number
  private readonly shrink: number

  constructor(init: ExitFxInit, total: number, shrink: number) {
    super(init)
    this.total = total
    this.shrink = shrink
  }

  drawMain(ctx: CanvasRenderingContext2D): void {
    const k = clamp(this.t / this.total)
    const s = 1 - this.shrink * k
    const cx = this.x + this.w / 2
    const cy = this.y + this.h / 2
    this.drawShadow(ctx, 1 - k)
    ctx.save()
    ctx.globalAlpha = 1 - k
    ctx.translate(cx, cy)
    ctx.scale(s, s)
    ctx.drawImage(this.bmp, -this.w / 2, -this.h / 2, this.w, this.h)
    ctx.restore()
  }
}

/** A full-width list row: it slides a few px aside as it fades out, both eased out. */
export class SlideFx extends ExitFx {
  readonly total: number
  private readonly distance: number

  constructor(init: ExitFxInit, tempo: { total: number; distance: number }) {
    super(init)
    this.total = tempo.total
    this.distance = tempo.distance
  }

  drawMain(ctx: CanvasRenderingContext2D): void {
    const k = easeOutCubic(clamp(this.t / this.total))
    this.drawShadow(ctx, 1 - k)
    ctx.save()
    ctx.globalAlpha = 1 - k
    ctx.drawImage(this.bmp, this.x + this.distance * k, this.y, this.w, this.h)
    ctx.restore()
  }
}

/** The seed of one exit: the same card burns the same way, consecutive exits differ. */
export function exitSeed(key: string, counter: number): number {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  }
  return (h ^ Math.imul(counter + 1, 2654435761)) >>> 0
}
