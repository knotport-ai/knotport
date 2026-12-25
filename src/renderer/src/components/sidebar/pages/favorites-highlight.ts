// The favorites' one highlight: it stretches from the tile that was open to the one that is, and stays on its tile
// while tiles are dragged around.
import { EASE, FrameLoop, moveEdges, REDUCED_MS, Tween, type Edges } from './sidebar-motion'

const TIMING = { leadMs: 260, trailMs: 420, trailDelayMs: 60, trail: EASE.softTrail }
const INSET = 2
const FADE_MS = 160
/** A dropped tile's slide into its place, as `useSortable` animates it, and a frame to spare. */
const SETTLE_MS = 240

type Place = { left: number; right: number; top: number }

export class FavoritesHighlight {
  private readonly edges: Edges = { left: new Tween(0), right: new Tween(0) }
  private readonly top = new Tween(0)
  private readonly opacity = new Tween(0)
  private readonly loop: FrameLoop
  private active: string | null = null
  private following = false
  private settleUntil = 0
  private followed = false

  constructor(
    private readonly grid: HTMLElement,
    private readonly element: HTMLElement,
    private readonly reducedMotion: () => boolean
  ) {
    this.loop = new FrameLoop(
      (now) => this.paint(now),
      (now) =>
        this.tracking(now) ||
        this.edges.left.busy(now) ||
        this.edges.right.busy(now) ||
        this.top.busy(now) ||
        this.opacity.busy(now)
    )
  }

  /** Marks the tile of star `key`, or none. The same star again, moved, takes its tile's new place at once. */
  show(key: string | null): void {
    const now = performance.now()
    const tile = this.tile(key)
    if (!tile) {
      this.active = null
      this.opacity.go(0, now, FADE_MS, EASE.out)
      this.loop.kick()
      return
    }
    const target = this.place(tile)
    if (this.active === null) {
      this.jump(target)
      this.opacity.go(1, now, FADE_MS, EASE.out)
    } else if (this.active !== key) {
      moveEdges(this.edges, target, now, TIMING, this.reducedMotion())
      this.top.go(
        target.top,
        now,
        this.reducedMotion() ? REDUCED_MS : TIMING.leadMs + TIMING.trailDelayMs,
        EASE.glide
      )
    } else if (
      !this.tracking(now) &&
      (this.edges.left.to !== target.left || this.top.to !== target.top)
    ) {
      this.jump(target)
    }
    this.active = key
    this.loop.kick()
  }

  /** While tiles slide aside for a drag, and until the dropped one lands, sits on the marked tile as drawn. */
  follow(on: boolean): void {
    this.following = on
    this.settleUntil = on || this.reducedMotion() ? 0 : performance.now() + SETTLE_MS
    this.loop.kick()
  }

  resize(): void {
    const tile = this.tile(this.active)
    if (tile) {
      this.jump(this.place(tile))
      this.paint(performance.now())
    }
  }

  dispose(): void {
    this.loop.stop()
  }

  private tracking(now: number): boolean {
    return this.following || now < this.settleUntil
  }

  private tile(key: string | null): HTMLElement | null {
    if (key === null) {
      return null
    }
    for (const tile of this.grid.querySelectorAll<HTMLElement>('[data-sidebar-favorite]')) {
      if (tile.dataset.sidebarFavorite === key) {
        return tile
      }
    }
    return null
  }

  /** Where the tile is laid out, before any drag moves it. */
  private place(tile: HTMLElement): Place {
    return {
      left: tile.offsetLeft + INSET,
      right: tile.offsetLeft + tile.offsetWidth - INSET,
      top: tile.offsetTop
    }
  }

  /** Where the tile is drawn now, mid-drag or mid-slide. */
  private drawn(tile: HTMLElement): Place {
    const box = tile.getBoundingClientRect()
    const grid = this.grid.getBoundingClientRect()
    return {
      left: box.left - grid.left + INSET,
      right: box.right - grid.left - INSET,
      top: box.top - grid.top
    }
  }

  private jump(target: Place): void {
    this.edges.left.set(target.left)
    this.edges.right.set(target.right)
    this.top.set(target.top)
  }

  private paint(now: number): void {
    const tile = this.tile(this.active)
    if (tile && this.tracking(now)) {
      this.jump(this.drawn(tile))
      this.followed = true
    } else if (this.followed) {
      this.followed = false
      if (tile) {
        this.jump(this.place(tile))
      }
    }
    const left = this.edges.left.at(now)
    const { style } = this.element
    style.transform = `translate(${left.toFixed(2)}px, ${this.top.at(now).toFixed(2)}px)`
    style.width = `${Math.max(0, this.edges.right.at(now) - left).toFixed(2)}px`
    style.opacity = this.opacity.at(now).toFixed(3)
  }
}
