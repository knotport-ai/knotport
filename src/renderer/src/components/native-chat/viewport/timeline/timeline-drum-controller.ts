// Moves the drum and the transcript together. React mounts the nodes once; every frame after that is
// written here, and no frame is requested once each spring has settled.
import { POINTER_REST_PX, TimelineDrag } from './timeline-drag'
import { clamp, drumIndexAtY, DRUM_RADIUS_PX, type DrumShape } from './timeline-drum-geometry'
import type { TimelineDrumHost, TimelineTranscript } from './timeline-drum-host'
import { TimelineDrumPainter } from './timeline-drum-painter'
import { timelinePlaceAcross, type TimelineItem, type TimelineScope } from './timeline-item'
import { TimelineLandingHold } from './timeline-landing-hold'
import { TimelinePreviewMotion } from './timeline-preview-motion'
import { critical, TimelineSpring, type SpringMotion } from './timeline-spring'
import { TimelineTranscriptMotion } from './timeline-transcript-motion'

const ROLL_IN_MESSAGES = 7
/** Critically damped, it is all but there in about 200ms. */
const WAKE_STIFFNESS = 900

export class TimelineDrumController {
  private items: readonly TimelineItem[] = []
  private scope: TimelineScope = 'all'
  private hits: ReadonlySet<number> | null = null
  private radius = DRUM_RADIUS_PX

  private readonly view = new TimelineSpring(0, 0.0005)
  private readonly wake = new TimelineSpring(0)
  readonly preview: TimelinePreviewMotion
  private readonly motion: TimelineTranscriptMotion
  private readonly painter: TimelineDrumPainter

  private mode: 'rest' | 'hover' | 'landed' = 'rest'
  private drag: TimelineDrag | null = null
  private readonly hold = new TimelineLandingHold()
  /** A message whose history is still being paged in. */
  private pending: string | null = null
  private pointer: { x: number; y: number } | null = null
  private reading = -1
  private frame = 0

  constructor(
    private readonly host: TimelineDrumHost,
    private readonly transcript: () => TimelineTranscript
  ) {
    this.painter = new TimelineDrumPainter(host)
    this.preview = new TimelinePreviewMotion(host.preview, host.showPreview, host.reducedMotion)
    this.motion = new TimelineTranscriptMotion(transcript, (item, rowTop) => {
      this.holdLanding(performance.now())
      // At its end the chat keeps following new messages; anywhere else the landing pins the row.
      // Updates still open there for the one picked.
      if (rowTop !== null || item.inUpdates) {
        transcript().land(item, rowTop ?? 0)
      }
    })
  }

  // ----- what it shows -----

  setItems(items: readonly TimelineItem[], scope: TimelineScope): void {
    const first = this.items.length === 0
    const switched = !first && scope !== this.scope
    if (switched) {
      // Whatever is under way counts in the old list's places, so it ends there.
      this.letGo()
      this.motion.finish(performance.now())
    }
    // Older history arriving above moves every index; the reader has not moved.
    const at = switched
      ? timelinePlaceAcross(this.items, this.reading, items)
      : items.findIndex((item) => item.id === this.items[this.reading]?.id)
    this.items = items
    this.scope = scope
    this.motion.setItems(items)
    if (items.length === 0) {
      return
    }
    if (at >= 0 && at !== this.reading) {
      const moved = at - this.reading
      this.view.shift(moved)
      this.motion.shift(moved)
      this.reading = at
      if (this.drag) {
        this.drag.place += moved
      }
    }
    if (first) {
      this.view.set(this.motion.readingIndex())
      this.setReading(this.view.target)
      if (!this.host.reducedMotion()) {
        this.view.set(Math.max(-0.4, this.reading - ROLL_IN_MESSAGES))
        this.view.go(this.reading, performance.now(), critical(170))
      }
    } else {
      this.setReading(clamp(this.reading, 0, items.length - 1))
      this.syncFromScroll()
    }
    this.requestFrame()
  }

  setHits(hits: readonly number[] | null): void {
    this.hits = hits === null || hits.length === 0 ? null : new Set(hits)
    // Its snippet marks what was searched for.
    this.preview.forget()
    this.requestFrame()
  }

  setLayout(centerY: number, radius: number): void {
    this.radius = radius
    this.preview.setLayout(centerY, radius)
    this.requestFrame()
  }

  private get shape(): DrumShape {
    return { count: this.items.length, radius: this.radius }
  }

  get readingIndex(): number {
    return Math.max(0, this.reading)
  }

  // ----- pointer: `x` is how far left of the axis, `y` the distance from the drum's centre -----

  pointerMove(x: number, y: number): void {
    const now = performance.now()
    if (this.drag) {
      this.dragTo(this.drag, x, y, now)
      return
    }
    const last = this.pointer
    // The drum turned under a resting pointer: only a real move aims again.
    if (this.mode === 'landed' && last && Math.hypot(x - last.x, y - last.y) <= POINTER_REST_PX) {
      return
    }
    this.pointer = { x, y }
    this.mode = 'hover'
    this.preview.open(now, this.view.at(now), this.items.length)
    this.aim(Math.round(drumIndexAtY(y, this.items.length, this.radius)), now, critical(1100))
  }

  pointerLeave(): void {
    if (this.drag) {
      return
    }
    const now = performance.now()
    this.mode = 'rest'
    this.pointer = null
    this.preview.close(now)
    // Back to where the reader is.
    this.view.go(this.reading, now, this.position(critical(150)))
    this.requestFrame()
  }

  pointerDown(y: number): void {
    const now = performance.now()
    this.motion.stop()
    this.drag = new TimelineDrag(y, this.shape)
    this.preview.open(now, this.view.at(now), this.items.length)
    this.aim(Math.round(this.drag.place), now, critical(1400))
  }

  private dragTo(drag: TimelineDrag, x: number, y: number, now: number): void {
    const scrubbing = drag.moved
    if (!drag.to(x, y, this.shape)) {
      return
    }
    const motion = this.position(critical(700))
    if (!scrubbing) {
      this.motion.beginScrub(drag.place, now, motion)
    }
    this.motion.scrubTo(drag.place, now, motion)
    this.aim(Math.round(drag.place), now, critical(1400))
  }

  pointerUp(inside: boolean): void {
    const { drag } = this
    if (!drag) {
      return
    }
    this.drag = null
    this.jumpTo(Math.round(drag.place))
    if (!inside) {
      this.pointer = null
    }
  }

  /** Its ticks changed or went away under the pointer, which lets go of them and leaves. */
  letGo(): void {
    this.pointerUp(false)
    this.pointerLeave()
  }

  wheel(delta: number): void {
    const scroller = this.transcript().scroller()
    if (!scroller || delta === 0) {
      return
    }
    const now = performance.now()
    this.hold.release()
    this.mode = 'landed'
    this.preview.close(now)
    this.motion.wheelBy(delta, scroller, now, this.host.reducedMotion())
    this.requestFrame()
  }

  // ----- keyboard, search and the transcript -----

  /** Steps from the last place asked for, so held keys keep moving while the chat glides. */
  stepBy(count: number): void {
    this.jumpTo((this.motion.goal ?? this.readingIndex) + count, { preview: true })
  }

  jumpTo(target: number, { preview = false } = {}): void {
    const index = clamp(Math.round(target), 0, this.items.length - 1)
    const item = this.items[index]
    const scroller = this.transcript().scroller()
    if (!item || !scroller) {
      return
    }
    const now = performance.now()
    this.motion.stop()
    this.mode = 'landed'
    if (preview) {
      this.preview.open(now, this.view.at(now), this.items.length)
    } else {
      this.preview.close(now)
    }
    this.aim(index, now, critical(150))
    this.setReading(index)
    if (item.slotIndex === null) {
      this.pending = item.id
      this.hold.waitForHistory(scroller.scrollTop)
      this.transcript().land(item, Math.round(scroller.clientHeight / 4))
      return
    }
    this.motion.glideTo(index, scroller, now, this.host.reducedMotion())
    this.requestFrame()
  }

  /** The transcript reached a message by its own means: a paged-in jump, or a link into the chat. */
  landed(id: string): void {
    const index = this.items.findIndex((item) => item.id === id)
    const item = this.items[index]
    if (!item || this.motion.goal !== null) {
      return
    }
    const now = performance.now()
    if (this.pending !== null) {
      this.pending = null
      this.transcript().flash(item)
    }
    this.holdLanding(now)
    this.setReading(index)
    this.view.go(index, now, this.position(critical(150)))
    this.requestFrame()
  }

  /** Paging ended, whether or not it found the message: read the place from the transcript again. */
  pagingEnded(): void {
    if (this.hold.waiting) {
      this.hold.release()
      this.syncFromScroll()
    }
  }

  /** The reader took the transcript itself: whatever was still moving it yields. */
  readerTookScroll(): void {
    this.motion.stop()
    this.hold.release()
    this.pending = null
    if (this.mode === 'landed') {
      this.dismissPreview()
    }
  }

  /** Rolls the full drum out of its quiet resting strip, or back; at once under reduced motion. */
  wakeTo(wake: 0 | 1): void {
    if (this.host.reducedMotion()) {
      this.wake.set(wake)
    } else {
      this.wake.go(wake, performance.now(), critical(WAKE_STIFFNESS))
    }
    this.requestFrame()
  }

  dismissPreview(): void {
    this.preview.close(performance.now())
    this.requestFrame()
  }

  syncFromScroll(): void {
    const scroller = this.transcript().scroller()
    if (!scroller || this.items.length === 0 || this.motion.drives) {
      return
    }
    const now = performance.now()
    if (this.hold.absorbs(scroller.scrollTop, now)) {
      return
    }
    const index = this.motion.readingIndex()
    if (index !== this.reading) {
      this.setReading(index)
    }
    if (this.mode !== 'hover' && !this.drag && this.view.target !== index) {
      this.view.go(index, now, this.position(critical(900)))
      this.requestFrame()
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.motion.stop()
    this.drag = null
  }

  // ----- frames -----

  private requestFrame(): void {
    if (this.frame === 0 && this.items.length > 0) {
      this.frame = requestAnimationFrame(this.onFrame)
    }
  }

  private readonly onFrame = (): void => {
    this.frame = 0
    const now = performance.now()
    this.motion.step(now)
    const count = this.items.length
    this.painter.paint({
      view: clamp(this.view.at(now), -0.4, count - 0.6),
      wake: clamp(this.wake.at(now), 0, 1),
      radius: this.radius,
      items: this.items,
      hits: this.hits
    })
    this.preview.paint(now, this.items[clamp(Math.round(this.view.target), 0, count - 1)])
    if ([this.motion, this.view, this.wake, this.preview].some((part) => part.busy(now))) {
      this.requestFrame()
    }
  }

  // ----- shared steps -----

  private aim(index: number, now: number, motion: SpringMotion): void {
    this.view.go(index, now, this.position(motion))
    this.preview.follow(index, this.items.length, now)
    this.requestFrame()
  }

  private holdLanding(now: number): void {
    this.hold.land(this.transcript().scroller()?.scrollTop ?? 0, now)
  }

  private setReading(index: number): void {
    this.reading = index
    this.host.onReading(index, this.items[index]!)
  }

  /** Reduced motion still moves positions, near instantly. */
  private position(motion: SpringMotion): SpringMotion {
    return this.host.reducedMotion() ? critical(6000) : motion
  }
}
