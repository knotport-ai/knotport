// The favorites' one highlight: it stretches from the tile that was open to the one that is.
import { EASE, FrameLoop, moveEdges, REDUCED_MS, Tween, type Edges } from './sidebar-motion'

const TIMING = { leadMs: 260, trailMs: 420, trailDelayMs: 60, trail: EASE.softTrail }
const INSET = 2
const FADE_MS = 160

export class FavoritesHighlight {
  private readonly edges: Edges = { left: new Tween(0), right: new Tween(0) }
  private readonly top = new Tween(0)
  private readonly opacity = new Tween(0)
  private readonly loop: FrameLoop
  private active = -1

  constructor(
    private readonly grid: HTMLElement,
    private readonly element: HTMLElement,
    private readonly reducedMotion: () => boolean
  ) {
    this.loop = new FrameLoop(
      (now) => this.paint(now),
      (now) =>
        this.edges.left.busy(now) ||
        this.edges.right.busy(now) ||
        this.top.busy(now) ||
        this.opacity.busy(now)
    )
  }

  /** Marks the tile at `index`, or none at -1. */
  show(index: number): void {
    const now = performance.now()
    const target = this.place(index)
    if (!target) {
      this.active = -1
      this.opacity.go(0, now, FADE_MS, EASE.out)
      this.loop.kick()
      return
    }
    if (this.active === -1) {
      this.jump(target)
      this.opacity.go(1, now, FADE_MS, EASE.out)
    } else {
      moveEdges(this.edges, target, now, TIMING, this.reducedMotion())
      this.top.go(
        target.top,
        now,
        this.reducedMotion() ? REDUCED_MS : TIMING.leadMs + TIMING.trailDelayMs,
        EASE.glide
      )
    }
    this.active = index
    this.loop.kick()
  }

  resize(): void {
    const target = this.place(this.active)
    if (target) {
      this.jump(target)
      this.paint(performance.now())
    }
  }

  dispose(): void {
    this.loop.stop()
  }

  private place(index: number): { left: number; right: number; top: number } | null {
    const tile = this.grid.querySelectorAll<HTMLElement>('[data-sidebar-favorite]')[index]
    return tile
      ? {
          left: tile.offsetLeft + INSET,
          right: tile.offsetLeft + tile.offsetWidth - INSET,
          top: tile.offsetTop
        }
      : null
  }

  private jump(target: { left: number; right: number; top: number }): void {
    this.edges.left.set(target.left)
    this.edges.right.set(target.right)
    this.top.set(target.top)
  }

  private paint(now: number): void {
    const left = this.edges.left.at(now)
    const { style } = this.element
    style.transform = `translate3d(${left.toFixed(2)}px, ${this.top.at(now).toFixed(2)}px, 0)`
    style.width = `${Math.max(0, this.edges.right.at(now) - left).toFixed(2)}px`
    style.opacity = this.opacity.at(now).toFixed(3)
  }
}
