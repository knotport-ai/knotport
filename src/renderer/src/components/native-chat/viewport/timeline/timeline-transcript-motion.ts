// Moves the transcript for the drum: a scrub that follows the pointer, and glides that end on a
// message or at a wheel's place.
import { clamp } from './timeline-drum-geometry'
import type { TimelineTranscript } from './timeline-drum-host'
import type { TimelineItem } from './timeline-item'
import {
  timelineLandingTop,
  timelineOffsets,
  timelineReadingIndex,
  timelineScrollTopFor
} from './timeline-offsets'
import { critical, TimelineSpring, type SpringMotion } from './timeline-spring'

/** A far jump glides only its last stretch. */
const GLIDE_MAX_VIEWPORTS = 1.5
const FLASH_WITHIN_PX = 48
/** A mouse wheel's notch eases; a trackpad's small steps are already smooth. */
const WHEEL_NOTCH_PX = 40

type Move = { index: number; flashed: boolean } | { top: number } | 'scrub'

export class TimelineTranscriptMotion {
  private items: readonly TimelineItem[] = []
  private unloaded = 0
  private readonly scrub = new TimelineSpring(0, 0.0005)
  /** Pixels between the transcript and where it is headed. */
  private readonly rest = new TimelineSpring(0, 0.6)
  private move: Move | null = null
  private offsets: Float64Array = new Float64Array(0)
  private offsetsKey = ''

  constructor(
    private readonly transcript: () => TimelineTranscript,
    /** A glide ended on its message, `rowTop` pixels down the pane; null when that is the chat's end. */
    private readonly onArrive: (item: TimelineItem, rowTop: number | null) => void
  ) {}

  setItems(items: readonly TimelineItem[]): void {
    this.items = items
    this.unloaded = Math.max(
      0,
      items.findIndex((item) => item.slotIndex !== null)
    )
    this.offsetsKey = ''
  }

  /** Older history arrived above, moving every index. */
  shift(by: number): void {
    this.scrub.shift(by)
    if (this.move !== null && this.move !== 'scrub' && 'index' in this.move) {
      this.move.index += by
    }
  }

  /** The message a jump is on its way to. */
  get goal(): number | null {
    const { move } = this
    return move !== null && move !== 'scrub' && 'index' in move ? move.index : null
  }

  /** Scrubs and jumps move the transcript, so its position says nothing new about the reader. */
  get drives(): boolean {
    return this.move === 'scrub' || this.goal !== null
  }

  busy(now: number): boolean {
    return this.move === 'scrub' ? this.scrub.busy(now) || this.rest.busy(now) : this.move !== null
  }

  stop(): void {
    this.move = null
  }

  /** Ends a glide at once, on its message. */
  finish(now: number): void {
    if (this.goal !== null) {
      this.rest.set(0)
      this.step(now)
    }
  }

  /** The message the reader is on. */
  readingIndex(): number {
    const scroller = this.transcript().scroller()
    if (!scroller) {
      return this.items.length - 1
    }
    this.refreshOffsets(scroller)
    return timelineReadingIndex(this.offsets, scroller)
  }

  beginScrub(place: number, now: number, motion: SpringMotion): void {
    const scroller = this.transcript().scroller()
    if (scroller) {
      this.move = 'scrub'
      this.refreshOffsets(scroller)
      this.scrub.set(place)
      this.rest.set(scroller.scrollTop - timelineScrollTopFor(this.offsets, place, scroller))
      this.rest.go(0, now, motion)
    }
  }

  scrubTo(place: number, now: number, motion: SpringMotion): void {
    this.scrub.go(place, now, motion)
  }

  /** Eases a mouse wheel's notch, adding to one still under way; a smaller step goes at once. */
  wheelBy(delta: number, scroller: HTMLElement, now: number, reducedMotion: boolean): void {
    if (Math.abs(delta) < WHEEL_NOTCH_PX || reducedMotion) {
      this.stop()
      this.transcript().scrollBy(delta)
      return
    }
    const { move } = this
    const from = move !== null && move !== 'scrub' && 'top' in move ? move.top : scroller.scrollTop
    const top = clamp(from + delta, 0, Math.max(0, scroller.scrollHeight - scroller.clientHeight))
    this.move = { top }
    this.rest.set(scroller.scrollTop - top)
    this.rest.go(0, now, critical(900))
  }

  glideTo(index: number, scroller: HTMLElement, now: number, reducedMotion: boolean): void {
    this.refreshOffsets(scroller)
    const reach = scroller.clientHeight * GLIDE_MAX_VIEWPORTS
    const distance = scroller.scrollTop - timelineLandingTop(this.offsets, index, scroller)
    this.move = { index, flashed: false }
    this.rest.set(reducedMotion ? 0 : clamp(distance, -reach, reach))
    this.rest.go(0, now, critical(190))
  }

  /** One frame's worth. */
  step(now: number): void {
    const scroller = this.transcript().scroller()
    const { move } = this
    if (!scroller || move === null) {
      return
    }
    this.refreshOffsets(scroller)
    if (move === 'scrub') {
      const top = timelineScrollTopFor(this.offsets, this.scrub.at(now), scroller)
      this.scrollTo(scroller, top + this.rest.at(now))
      return
    }
    const settled = !this.rest.busy(now)
    const rest = settled ? 0 : this.rest.at(now)
    if ('top' in move) {
      this.scrollTo(scroller, move.top + rest)
      if (settled) {
        this.move = null
      }
      return
    }
    this.stepGlide(move, scroller, rest, settled)
  }

  private stepGlide(
    glide: { index: number; flashed: boolean },
    scroller: HTMLElement,
    rest: number,
    settled: boolean
  ): void {
    const item = this.items[glide.index]
    if (!item) {
      this.move = null
      return
    }
    const top = timelineLandingTop(this.offsets, glide.index, scroller)
    this.scrollTo(scroller, top + rest, settled ? 0.01 : 0.5)
    if (!glide.flashed && Math.abs(rest) < FLASH_WITHIN_PX) {
      glide.flashed = true
      this.transcript().flash(item)
    }
    if (settled) {
      this.move = null
      const atEnd = top >= scroller.scrollHeight - scroller.clientHeight - 1
      this.onArrive(
        item,
        atEnd ? null : Math.round(this.offsets[glide.index]! - scroller.scrollTop)
      )
    }
  }

  private scrollTo(scroller: HTMLElement, top: number, slack = 0.5): void {
    const delta = top - scroller.scrollTop
    if (Math.abs(delta) >= slack) {
      this.transcript().scrollBy(delta)
    }
  }

  private refreshOffsets(scroller: HTMLElement): void {
    const key = `${scroller.scrollHeight}:${scroller.clientHeight}`
    if (key !== this.offsetsKey) {
      this.offsetsKey = key
      this.offsets = timelineOffsets(this.transcript().rowStarts(this.items), this.unloaded)
    }
  }
}
