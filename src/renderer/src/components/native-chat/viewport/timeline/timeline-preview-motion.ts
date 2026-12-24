// Where the preview card is and how much of it shows.
import { clamp, drumBarY, DRUM_RADIUS_PX } from './timeline-drum-geometry'
import type { TimelineItem } from './timeline-item'
import { critical, TimelineSpring, type SpringMotion } from './timeline-spring'

export const TIMELINE_PREVIEW_HEIGHT_PX = 56
const FOLLOW: SpringMotion = { stiffness: 620, damping: 46 }
const POPOVER_GAP_PX = 8

export class TimelinePreviewMotion {
  private readonly shown = new TimelineSpring(0)
  private readonly y = new TimelineSpring(0, 0.03)
  private item: TimelineItem | null = null
  private centerY = 0
  private radius = DRUM_RADIUS_PX
  private floor: number | null = null

  constructor(
    private readonly card: HTMLElement,
    private readonly show: (item: TimelineItem) => void,
    private readonly reducedMotion: () => boolean
  ) {}

  setLayout(centerY: number, radius: number): void {
    this.centerY = centerY
    this.radius = radius
  }

  /** The search popover's bottom edge, which the card stays below. */
  setFloor(bottom: number | null): void {
    this.floor = bottom
  }

  /** Fades in where it is needed: a hidden card has no place to travel from. */
  open(now: number, view: number, count: number): void {
    if (this.shown.at(now) < 0.05) {
      this.y.set(this.centerFor(clamp(view, 0, count - 1), count))
    }
    this.shown.go(1, now, this.reducedMotion() ? { fadeMs: 120 } : critical(700))
  }

  close(now: number): void {
    this.shown.go(0, now, this.reducedMotion() ? { fadeMs: 100 } : critical(500))
  }

  follow(index: number, count: number, now: number): void {
    this.y.go(this.centerFor(index, count), now, this.reducedMotion() ? critical(6000) : FOLLOW)
  }

  /** The card is rewritten next time it shows, even for the same message. */
  forget(): void {
    this.item = null
  }

  busy(now: number): boolean {
    return this.shown.busy(now) || this.y.busy(now)
  }

  paint(now: number, item: TimelineItem | undefined): void {
    const shown = clamp(this.shown.at(now), 0, 1)
    if (shown > 0 && item && item !== this.item) {
      this.item = item
      this.show(item)
    }
    const { style } = this.card
    const top = this.y.at(now) - TIMELINE_PREVIEW_HEIGHT_PX / 2
    style.opacity = shown.toFixed(3)
    style.visibility = shown > 0 ? 'visible' : 'hidden'
    style.transform = `translate3d(${((1 - shown) * 8).toFixed(2)}px,${top.toFixed(2)}px,0) scale(${(0.97 + 0.03 * shown).toFixed(4)})`
  }

  private centerFor(index: number, count: number): number {
    const half = TIMELINE_PREVIEW_HEIGHT_PX / 2
    const bar = this.centerY + drumBarY(index, count, this.radius)
    const floor = this.floor === null ? Number.NEGATIVE_INFINITY : this.floor + POPOVER_GAP_PX
    return Math.max(
      clamp(bar, this.centerY - this.radius + half, this.centerY + this.radius),
      floor + half
    )
  }
}
