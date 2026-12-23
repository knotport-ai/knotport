// Moves one burst between its layouts. The transcript's height changes in one place only: `resize`,
// once a frame, to the lowest edge of the bubbles as drawn, so room, scroll and bubble move as one.
import {
  endRowEntrances,
  readExpandedLayout,
  readMergedLayout,
  trailingSpace,
  type Box,
  type BubbleLayout,
  type MergedLayout
} from './burst-geometry'
import { crossfadeBurst } from './burst-crossfade'
import { BurstLayers, showInkParts, type InkPiece } from './burst-layers'
import {
  grownBox,
  isDrawnOnLayers,
  paintArrival,
  paintFold,
  paintGrowth,
  type BurstGrowth,
  type BurstInk,
  type BurstPart,
  type BurstScene,
  type BurstSide,
  type Painted
} from './burst-paint'
import { BurstSpring, clamp01 } from './burst-spring'

/** Bubbles slide along their own rows first, then the rows close, so no two texts ever cross. */
const ROW_LAG_S = 0.07
const ARRIVAL_STAGGER_S = 0.06

type Motion = 'fold' | 'arrive' | 'grow'

const spring = (value: number, travel: number): BurstSpring =>
  new BurstSpring(value, Math.min(0.02, 0.6 / Math.max(1, Math.abs(travel))))

export class BurstStage {
  private motion: Motion | null = null
  private layers: BurstLayers | null = null
  private expanded: BubbleLayout[] = []
  private merged: MergedLayout | null = null
  private parts: BurstPart[] = []
  private inks: BurstInk[] = []
  private wrappedInk: InkPiece | null = null
  private mergedMeta: InkPiece | null = null
  private growth: BurstGrowth | null = null
  private restingMerged: Box | null = null
  private readonly hidden = new Set<HTMLElement>()
  private frame = 0
  private lastTime: number | null = null
  private elapsed = 0
  private span = 0.5
  private startHeight = 0
  private expandedSpace = 0
  private mergedSpace = 0
  private onDone: (() => void) | null = null
  private fades: Animation[] = []

  constructor(
    private readonly root: HTMLElement,
    private readonly side: BurstSide,
    private readonly onFrame: (bubble: Box) => void
  ) {}

  /** Reads where the bubble is at rest: the badge follows it, and later messages grow it. */
  rest(): void {
    if (this.motion !== null || this.fades.length > 0) {
      return
    }
    this.restingMerged = readMergedLayout(this.root)?.box ?? null
    const bubble = this.restingMerged ?? readExpandedLayout(this.root)[0]?.box
    if (bubble) {
      this.onFrame(bubble)
    }
  }

  /** Both layouts are mounted. Runs the bubbles into one, or back out of it, from wherever they are. */
  fold(folded: boolean, onDone: () => void): void {
    const resumed = this.motion === 'fold'
    if (!resumed) {
      this.clear()
    }
    this.releaseHeight()
    this.expanded = readExpandedLayout(this.root)
    this.expandedSpace = trailingSpace(this.root, this.expanded)
    this.merged = readMergedLayout(this.root)
    if (!this.merged || this.merged.parts.length !== this.expanded.length) {
      onDone()
      return
    }
    // The merged layout is lifted out of the flow, so its row padding is read off its own row.
    const row = this.root.querySelector<HTMLElement>(':scope > [data-burst-merged]')!
    this.mergedSpace =
      row.getBoundingClientRect().bottom - this.merged.bubble.getBoundingClientRect().bottom
    const { merged, expanded } = this
    const count = expanded.length
    if (!resumed) {
      this.startHeight = folded
        ? this.root.getBoundingClientRect().height
        : merged.box.y + merged.box.h + this.mergedSpace
      this.parts = expanded.map((bubble, index) => ({
        slide: spring(folded ? 0 : 1, merged.parts[index]!.x - bubble.textBox.x),
        rise: spring(folded ? 0 : 1, merged.box.y - bubble.box.y),
        arrival: null
      }))
      this.startLayers(expanded[0]!)
      expanded.forEach((bubble, index) => this.addExpandedInk(bubble, index))
      this.addWrappedInk(merged)
      this.motion = 'fold'
    }
    const stagger = Math.min(0.012, 0.03 / Math.max(1, count - 1))
    this.parts.forEach((part, index) => {
      if (folded) {
        part.slide.to(1)
        part.rise.to(1, ROW_LAG_S + (count - 1 - index) * stagger)
      } else {
        part.rise.to(0, index * stagger)
        part.slide.to(0, ROW_LAG_S)
      }
    })
    this.elapsed = 0
    this.span = ROW_LAG_S + 0.42 + stagger * (count - 1)
    expanded.forEach(({ bubble }) => this.hide(bubble))
    this.hide(row)
    this.run(onDone)
  }

  /** Reduced motion: no layers, no springs, one short crossfade at the final height. */
  crossfade(folded: boolean, onDone: () => void): void {
    this.clear()
    this.fades = crossfadeBurst(this.root, folded)
    const [fade] = this.fades
    if (fade) {
      fade.finished.then(onDone, () => undefined)
    } else {
      onDone()
    }
  }

  /** The last `added` bubbles were just mounted: each peels off the lower edge of the one before. */
  arrive(added: number): void {
    const joining = this.motion === 'arrive' ? this.parts : []
    const resumedHeight = this.root.getBoundingClientRect().height
    if (joining.length === 0) {
      this.clear()
    }
    this.releaseHeight()
    endRowEntrances(this.root)
    this.expanded = readExpandedLayout(this.root)
    this.expandedSpace = trailingSpace(this.root, this.expanded)
    const count = this.expanded.length
    const first = count - added
    if (first < 1) {
      return
    }
    const previous = this.expanded[first - 1]!.box
    this.startHeight =
      joining.length > 0 ? resumedHeight : previous.y + previous.h + this.expandedSpace
    this.layers?.remove()
    this.startLayers(this.expanded[0]!)
    this.inks = []
    this.parts = this.expanded.map((bubble, index) => {
      const above = this.expanded[index - 1]?.box
      const travel = above ? bubble.box.y + bubble.box.h - (above.y + above.h) : 1
      const arrival = index >= first ? spring(0, travel) : (joining[index]?.arrival ?? null)
      if (index >= first) {
        arrival?.to(1, (index - first) * ARRIVAL_STAGGER_S)
      }
      return { slide: spring(0, 1), rise: spring(0, 1), arrival }
    })
    this.expanded.forEach((bubble, index) => {
      if (isDrawnOnLayers(this.parts, index)) {
        this.addExpandedInk(bubble, index)
        this.hide(bubble.bubble)
      }
    })
    this.motion = 'arrive'
    this.run(() => this.clear())
  }

  /** A folded burst took in more messages: the one bubble widens and the new words fade in. */
  grow(added: number): void {
    const from =
      this.growth && this.merged ? grownBox(this.growth, this.merged) : this.restingMerged
    const height = this.root.getBoundingClientRect().height
    const resumed = this.motion === 'grow'
    this.clear()
    this.releaseHeight()
    const merged = readMergedLayout(this.root)
    if (!from || !merged) {
      return
    }
    this.merged = merged
    this.mergedSpace = trailingSpace(this.root, [merged])
    this.startHeight = resumed ? height : from.y + from.h + this.mergedSpace
    this.startLayers(merged)
    const text = this.layers!.addInk(merged.text, merged.textBox)
    const addition = this.layers!.addInk(merged.text, merged.textBox)
    const kept = merged.parts.length - added
    showInkParts(text, (index) => index < kept)
    showInkParts(addition, (index) => index >= kept)
    this.mergedMeta = merged.meta ? this.layers!.addInk(merged.meta, merged.metaBox!) : null
    this.growth = { from, spring: spring(0, merged.box.w - from.w), text, added: addition }
    this.growth.spring.to(1)
    this.hide(merged.bubble)
    this.motion = 'grow'
    this.run(() => this.clear())
  }

  /** Back to ordinary elements: no layer, no filter, no fixed height. */
  clear(): void {
    cancelAnimationFrame(this.frame)
    this.motion = null
    this.onDone = null
    this.layers?.remove()
    this.layers = null
    this.inks = []
    this.wrappedInk = null
    this.mergedMeta = null
    this.growth = null
    this.fades.forEach((fade) => fade.cancel())
    this.fades = []
    for (const element of this.hidden) {
      element.style.removeProperty('opacity')
    }
    this.hidden.clear()
    this.releaseHeight()
  }

  private releaseHeight(): void {
    this.root.style.removeProperty('height')
    this.root.style.removeProperty('overflow')
  }

  /** By opacity, which keeps it clickable and is not the property a send flight sets and clears. */
  private hide(element: HTMLElement): void {
    element.style.opacity = '0'
    this.hidden.add(element)
  }

  private startLayers(sample: BubbleLayout): void {
    this.layers = new BurstLayers(this.root, sample)
  }

  private addExpandedInk(bubble: BubbleLayout, index: number): void {
    this.inks[index] = {
      text: this.layers!.addInk(bubble.text, bubble.textBox),
      meta: bubble.meta ? this.layers!.addInk(bubble.meta, bubble.metaBox!) : null
    }
  }

  /** Words that break across lines once merged have no single place to slide to, so they fade over. */
  private addWrappedInk(merged: MergedLayout): void {
    const wraps = merged.parts.map(
      (part, index) => part.wraps || Boolean(this.expanded[index]?.wraps)
    )
    if (!wraps.includes(true)) {
      return
    }
    this.wrappedInk = this.layers!.addInk(merged.text, merged.textBox)
    showInkParts(this.wrappedInk, (index) => Boolean(wraps[index]))
  }

  private run(onDone: () => void): void {
    this.onDone = onDone
    this.root.style.overflow = 'clip'
    this.paint()
    cancelAnimationFrame(this.frame)
    this.lastTime = null
    const tick = (time: number): void => {
      // The commit that starts a motion can be slow, so its own time is no part of the motion.
      const seconds =
        this.lastTime === null ? 1 / 60 : Math.min(1 / 30, (time - this.lastTime) / 1000)
      this.lastTime = time
      this.frame = requestAnimationFrame(tick)
      if (this.step(seconds)) {
        this.paint()
        return
      }
      cancelAnimationFrame(this.frame)
      this.onDone?.()
    }
    this.frame = requestAnimationFrame(tick)
  }

  private step(seconds: number): boolean {
    this.elapsed += seconds
    const springs = this.growth
      ? [this.growth.spring]
      : this.parts.flatMap(({ slide, rise, arrival }) =>
          arrival ? [arrival] : this.motion === 'fold' ? [slide, rise] : []
        )
    springs.forEach((entry) => entry.step(seconds))
    return springs.some((entry) => !entry.settled)
  }

  private paint(): void {
    if (this.motion === 'fold') {
      this.show(
        paintFold(this.scene, {
          merged: this.merged!,
          wrappedInk: this.wrappedInk,
          mergedSpace: this.mergedSpace,
          progress: clamp01(this.elapsed / this.span)
        })
      )
    } else if (this.motion === 'arrive') {
      this.show(paintArrival(this.scene))
    } else if (this.motion === 'grow') {
      this.show(
        paintGrowth(this.layers!, this.growth!, {
          merged: this.merged!,
          meta: this.mergedMeta,
          mergedSpace: this.mergedSpace
        })
      )
    }
  }

  private get scene(): BurstScene {
    const { side, expanded, parts, inks, expandedSpace } = this
    return { layers: this.layers!, side, expanded, parts, inks, expandedSpace }
  }

  private show({ height, bubble }: Painted): void {
    this.resize(height)
    this.onFrame(bubble)
  }

  /** Whole pixels past the starting height, so the scroll offset and the content move as one. */
  private resize(height: number): void {
    this.root.style.height = `${this.startHeight + Math.round(height - this.startHeight)}px`
  }
}
