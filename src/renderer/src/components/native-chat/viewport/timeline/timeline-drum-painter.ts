// Writes one frame of the drum: a fixed pool of tick nodes, and only their transform and opacity.
import {
  clamp,
  DRUM_POOL_SIZE,
  drumBar,
  drumCenter,
  drumTick,
  drumUnderBar,
  drumVisibleRange,
  type DrumTickTone
} from './timeline-drum-geometry'
import type { TimelineItem } from './timeline-item'

export type TimelineDrumElements = {
  ticks: readonly HTMLElement[]
  bar: HTMLElement
  position: HTMLElement
  total: HTMLElement
}

export type TimelineDrumFrame = {
  view: number
  /** 0 is the quiet resting strip, 1 the full drum. */
  wake: number
  radius: number
  items: readonly TimelineItem[]
  /** Indexes a search kept; null while nothing is searched for. */
  hits: ReadonlySet<number> | null
}

const px = (value: number): string => `${value.toFixed(2)}px`

function toneOf(index: number, hits: ReadonlySet<number> | null): DrumTickTone {
  return hits === null ? 'plain' : hits.has(index) ? 'hit' : 'miss'
}

export class TimelineDrumPainter {
  /** What each pooled node last drew, so an idle node is written once. */
  private readonly drawn = Array.from<string | null>({ length: DRUM_POOL_SIZE }).fill(null)
  private positionText = ''
  private totalText = ''

  constructor(private readonly elements: TimelineDrumElements) {}

  paint({ view, wake, radius, items, hits }: TimelineDrumFrame): void {
    const count = items.length
    const center = drumCenter(view, count)
    const [first, last] = drumVisibleRange(center, count)
    const used = new Set<number>()
    for (let index = first; index <= last; index += 1) {
      const slot = index % DRUM_POOL_SIZE
      used.add(slot)
      const shown = drumUnderBar(index, view, wake)
      this.paintTick(slot, index, center, wake, radius, items[index]!, toneOf(index, hits), shown)
    }
    for (const [slot, drawn] of this.drawn.entries()) {
      if (drawn !== null && !used.has(slot)) {
        this.drawn[slot] = null
        this.elements.ticks[slot]!.style.opacity = '0'
      }
    }
    const bar = drumBar(view, count, radius, wake)
    this.elements.bar.style.transform = `translate3d(0,${px(bar.y)},0) scale(${bar.scaleX.toFixed(4)},${bar.scaleY.toFixed(3)})`
    this.elements.bar.style.opacity = bar.opacity.toFixed(3)
    const position = String(clamp(Math.round(view), 0, count - 1) + 1)
    if (position !== this.positionText) {
      this.positionText = position
      this.elements.position.textContent = position
    }
    if (String(count) !== this.totalText) {
      this.totalText = String(count)
      this.elements.total.textContent = this.totalText
    }
  }

  private paintTick(
    slot: number,
    index: number,
    center: number,
    wake: number,
    radius: number,
    item: TimelineItem,
    tone: DrumTickTone,
    shown: number
  ): void {
    const node = this.elements.ticks[slot]!
    const look = tone === 'hit' && item.decision ? 'decision' : tone
    if (this.drawn[slot] !== look) {
      this.drawn[slot] = look
      node.dataset.tone = look
    }
    const tick = drumTick(index, center, radius, wake, tone)
    node.style.transform = `translate3d(0,${px(tick.y)},0) scale(${tick.scaleX.toFixed(4)},${tick.scaleY.toFixed(3)})`
    node.style.opacity = (tick.opacity * shown).toFixed(3)
  }
}
