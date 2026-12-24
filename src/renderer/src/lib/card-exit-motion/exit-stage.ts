// The one overlay every exit draws on. It exists only while something is leaving or settling: a fixed,
// pointer-transparent canvas appended on the first exit and removed (with its backing store) when the
// last card rests, so an idle window pays nothing. Each frame reads layout first, then writes.
import { e2eConfig } from '@/app-shell/startup/e2e-config'
import type { ExitBounds, ExitFx, NeighborMods } from './exit-fx-base'
import { context2d, roundRectPath } from './exit-math'
import { drawRim, HeatHaze } from './exit-neighbor-visuals'
import { EXIT_ITEM_ATTR, ReflowField, type TrackedCard } from './exit-reflow'
import { releaseFlameBuffer } from './exit-sprites'
import { EVERYDAY_TEMPO, type ExitTempo } from './exit-tempo'

export type ActiveExit = {
  fx: ExitFx
  /** Where this exit may draw. */
  clip: ExitBounds
  /** Its neighbours as tracked cards, for rims and haze. */
  neighbors: readonly { card: TrackedCard; view: Parameters<ExitFx['affect']>[0] }[]
  /** The key its tugs are stored under on each neighbour. */
  tugKey: object
}

/** Frame timings for verification builds: our own work per frame, and setup per exit. */
export type ExitFrameStats = { frameMs: number[]; intervalMs: number[]; setupMs: number[] }

const MAX_DT = 0.05
const OVERLAY_Z_INDEX = '40'

function cardRadius(card: TrackedCard): number {
  return Number.parseFloat(getComputedStyle(card.el).borderTopLeftRadius) || 0
}

export class ExitStage {
  readonly field = new ReflowField()
  private readonly haze = new HeatHaze()
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private exits: ActiveExit[] = []
  private frame = 0
  private last = 0
  private tempo: ExitTempo = EVERYDAY_TEMPO
  private readonly radii = new WeakMap<HTMLElement, number>()
  readonly stats: ExitFrameStats = { frameMs: [], intervalMs: [], setupMs: [] }
  private readonly recordStats = e2eConfig.exposeStore

  constructor() {
    if (this.recordStats) {
      window.__knotportCardExitStats = this.stats
    }
  }

  get active(): boolean {
    return this.frame !== 0
  }

  add(exit: ActiveExit, tempo: ExitTempo, setupStart: number): void {
    this.ensureCanvas()
    this.tempo = tempo
    this.exits.push(exit)
    // The first frame is drawn in the click's own task: nothing waits for the next animation frame.
    try {
      this.render()
    } catch (error) {
      this.exits = this.exits.filter((entry) => entry !== exit)
      throw error
    }
    if (!this.frame) {
      this.last = performance.now()
      this.frame = requestAnimationFrame(this.tick)
    }
    if (this.recordStats) {
      this.push(this.stats.setupMs, performance.now() - setupStart)
    }
  }

  private push(list: number[], value: number): void {
    list.push(value)
    if (list.length > 4000) {
      list.splice(0, list.length - 4000)
    }
  }

  private ensureCanvas(): void {
    const dpr = window.devicePixelRatio || 1
    const w = window.innerWidth
    const h = window.innerHeight
    if (!this.canvas) {
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden', 'true')
      canvas.dataset.cardExitOverlay = ''
      Object.assign(canvas.style, {
        position: 'fixed',
        left: '0',
        top: '0',
        pointerEvents: 'none',
        zIndex: OVERLAY_Z_INDEX
      })
      document.body.appendChild(canvas)
      this.canvas = canvas
      this.ctx = context2d(canvas)
    }
    const canvas = this.canvas
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
    }
  }

  /** After a failed start: with nothing running, nothing this stage made is left behind. */
  settleIfIdle(): void {
    if (!this.frame) {
      this.abort()
    }
  }

  /** Stops every exit at once; a broken frame must never leave the overlay or a transform behind. */
  private abort(): void {
    for (const exit of this.exits) {
      exit.fx.dispose()
    }
    this.exits = []
    if (this.frame) {
      cancelAnimationFrame(this.frame)
    }
    this.teardown()
  }

  private readonly tick = (now: number): void => {
    try {
      this.frameAt(now)
    } catch (error) {
      console.warn('Card exit motion stopped', error)
      this.abort()
    }
  }

  private frameAt(now: number): void {
    const started = performance.now()
    const dt = Math.min(MAX_DT, Math.max(0, (now - this.last) / 1000))
    if (this.recordStats) {
      this.push(this.stats.intervalMs, now - this.last)
    }
    this.last = now
    this.field.measure(started)
    for (const exit of this.exits) {
      exit.fx.step(dt)
    }
    const done = this.exits.filter((exit) => exit.fx.finished())
    for (const exit of done) {
      exit.fx.dispose()
      for (const { card } of exit.neighbors) {
        card.tugs.delete(exit.tugKey)
      }
    }
    this.exits = this.exits.filter((exit) => !done.includes(exit))
    this.field.step(started, dt, this.tempo.spring, this.tempo.nudge)
    const shimmering = new Set<TrackedCard>()
    for (const exit of this.exits) {
      for (const { card } of exit.neighbors) {
        shimmering.add(card)
      }
    }
    if (this.exits.length) {
      this.ensureCanvas()
      this.render()
    }
    // Cards no exit is next to any more lose their haze here.
    this.haze.apply(shimmering, started)
    if (this.recordStats) {
      this.push(this.stats.frameMs, performance.now() - started)
    }
    if (this.exits.length || !this.field.resting()) {
      this.frame = requestAnimationFrame(this.tick)
    } else {
      this.teardown()
    }
  }

  private radiusOf(card: TrackedCard): number {
    let r = this.radii.get(card.el)
    if (r === undefined) {
      r = cardRadius(card)
      this.radii.set(card.el, r)
    }
    return r
  }

  private clipTo(ctx: CanvasRenderingContext2D, clip: ExitBounds): void {
    ctx.beginPath()
    ctx.rect(clip.left, clip.top, clip.right - clip.left, clip.bottom - clip.top)
    ctx.clip()
  }

  private render(): void {
    const ctx = this.ctx
    const canvas = this.canvas
    if (!ctx || !canvas) {
      return
    }
    const dpr = canvas.width / Math.max(1, window.innerWidth)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const dark = document.documentElement.classList.contains('dark')
    // Backlight and residue sit behind the cards: drawn first, then cut out where cards show.
    for (const exit of this.exits) {
      ctx.save()
      this.clipTo(ctx, exit.clip)
      exit.fx.drawUnder(ctx)
      ctx.restore()
    }
    ctx.save()
    ctx.globalCompositeOperation = 'destination-out'
    for (const card of this.field.cardsIn(document.body)) {
      if (
        card.opaque &&
        card.el.getAttribute(EXIT_ITEM_ATTR) === 'card' &&
        card.el.style.visibility !== 'hidden'
      ) {
        roundRectPath(
          ctx,
          card.rect.left,
          card.rect.top,
          card.rect.width,
          card.rect.height,
          this.radiusOf(card)
        )
        ctx.fill()
      }
    }
    ctx.restore()
    // Neighbours: warm rims on the side facing the fire, and the haze strength for this frame.
    const mods = new Map<TrackedCard, NeighborMods>()
    for (const exit of this.exits) {
      for (const { card, view } of exit.neighbors) {
        const m = mods.get(card) ?? { rims: [], shimmer: 0, shimmerTop: false }
        exit.fx.affect(view, m)
        mods.set(card, m)
      }
    }
    for (const [card, m] of mods) {
      card.shimmer = m.shimmer
      card.shimmerTop = m.shimmerTop
      const rect = { x: card.rect.left, y: card.rect.top, w: card.rect.width, h: card.rect.height }
      for (const rim of m.rims) {
        drawRim(ctx, rect, this.radiusOf(card), rim, dark)
      }
    }
    for (const exit of this.exits) {
      ctx.save()
      this.clipTo(ctx, exit.clip)
      exit.fx.drawMain(ctx)
      exit.fx.drawOver(ctx)
      ctx.restore()
    }
  }

  /** Idle again: the overlay, filters, transforms and buffers all go. */
  private teardown(): void {
    this.frame = 0
    this.field.clear()
    this.haze.clear()
    if (this.canvas) {
      this.canvas.width = 0
      this.canvas.height = 0
      this.canvas.remove()
    }
    this.canvas = null
    this.ctx = null
    releaseFlameBuffer()
  }
}

let stage: ExitStage | null = null

export function exitStage(): ExitStage {
  stage ??= new ExitStage()
  return stage
}
