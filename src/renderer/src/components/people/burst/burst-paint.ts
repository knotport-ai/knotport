// Draws one frame of a burst's motion on its layers, and says how tall the burst is at that moment.
import type { Box, BubbleLayout, MergedLayout } from './burst-geometry'
import type { BurstLayers, InkPiece } from './burst-layers'
import { clamp01, lerp, smoothstep, type BurstSpring } from './burst-spring'

const FOLD_BLUR = 7
const PEEL_BLUR = 4.5
const NECK_PX = 13

export type BurstSide = 'own' | 'peer'
export type BurstPart = { slide: BurstSpring; rise: BurstSpring; arrival: BurstSpring | null }
export type BurstInk = { text: InkPiece; meta: InkPiece | null }
export type BurstScene = {
  layers: BurstLayers
  side: BurstSide
  expanded: readonly BubbleLayout[]
  parts: readonly BurstPart[]
  inks: readonly BurstInk[]
  /** Room kept below the last separate bubble. */
  expandedSpace: number
}
export type FoldTarget = {
  merged: MergedLayout
  /** Words that break across lines once merged. */
  wrappedInk: InkPiece | null
  mergedSpace: number
  progress: number
}
/** The burst's height, and the bubble its badge sits beside. */
export type Painted = { height: number; bubble: Box }

/** A bubble is drawn on the layers while it, or the one peeling off it, is on the move. */
export function isDrawnOnLayers(parts: readonly BurstPart[], index: number): boolean {
  return Boolean(parts[index]?.arrival || parts[index + 1]?.arrival)
}

/** Every bubble somewhere between its own place and its slot in the one merged bubble. */
export function paintFold(
  { layers, expanded, parts, inks, expandedSpace }: BurstScene,
  { merged, wrappedInk, mergedSpace, progress }: FoldTarget
): Painted {
  let bottom = 0
  let space = 0
  let lead = merged.box
  let edge = 0
  expanded.forEach((bubble, index) => {
    const slide = parts[index]!.slide.value
    const rise = parts[index]!.rise.value
    const target = merged.parts[index]!
    const last = index === expanded.length - 1
    const inset = bubble.textBox.x - bubble.box.x
    const next = merged.parts[index + 1]
    // Slots overlap by their padding. The last one opens to the whole merged bubble behind them.
    const slot: Box =
      last || target.wraps || !next || next.y !== target.y
        ? merged.box
        : { ...merged.box, x: target.x - inset, w: next.x - target.x + 2 * inset }
    const box: Box = {
      x: lerp(bubble.box.x, slot.x, slide),
      y: lerp(bubble.box.y, slot.y, rise),
      w: lerp(bubble.box.w, slot.w, slide),
      h: lerp(bubble.box.h, slot.h, rise)
    }
    const corners = bubble.corners.map((corner, at) => lerp(corner, merged.corners[at]!, rise))
    layers.shape(index, box, [corners[0]!, corners[1]!, corners[2]!, corners[3]!])
    const ink = inks[index]!
    const fades = target.wraps || bubble.wraps
    ink.text.place(
      fades ? bubble.textBox.x : lerp(bubble.textBox.x, target.x, slide),
      lerp(bubble.textBox.y, target.y, rise),
      fades ? 1 - smoothstep(0, 0.5, slide) : 1
    )
    if (bubble.metaBox) {
      // The merged bubble shows the last message's time and receipt, so that one simply rides along.
      ink.meta?.place(
        box.x + box.w - (bubble.box.x + bubble.box.w - bubble.metaBox.x),
        box.y + box.h - (bubble.box.y + bubble.box.h - bubble.metaBox.y),
        last ? 1 : 1 - smoothstep(0, 0.35, slide)
      )
    }
    if (index === 0) {
      lead = box
      edge = box.x + box.w
    }
    // The badge moves out of the way of whatever rises beside the first bubble.
    const beside = smoothstep(0, 12, lead.y + lead.h + 4 - box.y)
    edge = Math.max(edge, lerp(lead.x + lead.w, box.x + box.w, beside))
    bottom = Math.max(bottom, box.y + box.h)
    space = lerp(expandedSpace, mergedSpace, rise)
  })
  wrappedInk?.place(merged.textBox.x, merged.textBox.y, smoothstep(0.7, 1, parts[0]!.rise.value))
  layers.setMelt(FOLD_BLUR * Math.sin(Math.PI * progress) ** 0.9)
  return { height: bottom + space, bubble: { ...lead, w: edge - lead.x } }
}

/** Each new bubble leaves the lower edge of the one above it, joined by a neck until it lets go. */
export function paintArrival({
  layers,
  side,
  expanded,
  parts,
  inks,
  expandedSpace
}: BurstScene): Painted {
  const drawn: { w: number; bottom: number }[] = []
  let melt = 0
  let neck: Box | null = null
  expanded.forEach((bubble, index) => {
    const { box, corners } = bubble
    const above = drawn[index - 1]
    const arrival = parts[index]!.arrival
    let current = box
    let opacity = 1
    let clip = ''
    if (arrival && above) {
      const progress = clamp01(arrival.value)
      const aboveBox = expanded[index - 1]!.box
      const travel = box.y + box.h - (aboveBox.y + aboveBox.h)
      const y = above.bottom - box.h + travel * progress
      // Slightly ahead of the drop, so a bubble has its width before its words appear.
      const w = lerp(Math.min(box.w, above.w), box.w, 1 - (1 - progress) ** 2)
      current = { x: side === 'own' ? box.x + box.w - w : box.x, y, w, h: box.h }
      opacity = smoothstep(0.45, 0.85, progress)
      const cut = Math.max(0, box.w - w - (bubble.textBox.x - box.x) + 9)
      if (cut > 0.25 && w < box.w - 0.5) {
        clip = side === 'own' ? `inset(-4px 0 -4px ${cut}px)` : `inset(-4px ${cut}px -4px 0)`
      }
      melt = Math.max(melt, PEEL_BLUR * Math.max(0, Math.sin(Math.PI * progress)) ** 1.15)
      const size = NECK_PX * smoothstep(0.5, 0.78, progress) * (1 - smoothstep(0.8, 0.95, progress))
      if (size > 0.5) {
        const x = side === 'own' ? box.x + box.w - 30 : box.x + 30
        neck = {
          x: x - size / 2,
          y: (above.bottom + y) / 2 - size / 2,
          w: size,
          h: size
        }
      }
    }
    drawn.push({ w: current.w, bottom: current.y + current.h })
    if (!isDrawnOnLayers(parts, index)) {
      return
    }
    layers.shape(index, current, corners)
    const drop = current.y - box.y
    const ink = inks[index]!
    ink.text.place(bubble.textBox.x, bubble.textBox.y + drop, opacity, clip)
    if (bubble.metaBox) {
      ink.meta?.place(
        side === 'own' ? bubble.metaBox.x : bubble.metaBox.x - (box.w - current.w),
        bubble.metaBox.y + drop,
        opacity
      )
    }
  })
  layers.shape(expanded.length, neck)
  layers.setMelt(melt)
  return {
    height: Math.max(...drawn.map(({ bottom }) => bottom)) + expandedSpace,
    bubble: expanded[0]!.box
  }
}

/** A folded burst on its way from the size it had to the size its new words need. */
export type BurstGrowth = { from: Box; spring: BurstSpring; text: InkPiece; added: InkPiece }

export function grownBox({ from, spring }: BurstGrowth, { box: to }: MergedLayout): Box {
  return {
    x: lerp(from.x, to.x, spring.value),
    y: lerp(from.y, to.y, spring.value),
    w: lerp(from.w, to.w, spring.value),
    h: lerp(from.h, to.h, spring.value)
  }
}

export function paintGrowth(
  layers: BurstLayers,
  growth: BurstGrowth,
  {
    merged,
    meta,
    mergedSpace
  }: { merged: MergedLayout; meta: InkPiece | null; mergedSpace: number }
): Painted {
  const box = grownBox(growth, merged)
  layers.shape(0, box, merged.corners)
  const x = merged.textBox.x + box.x - merged.box.x
  growth.text.place(x, merged.textBox.y, 1)
  growth.added.place(x, merged.textBox.y, smoothstep(0.45, 0.85, growth.spring.value))
  if (merged.metaBox) {
    meta?.place(
      box.x + box.w - (merged.box.x + merged.box.w - merged.metaBox.x),
      box.y + box.h - (merged.box.y + merged.box.h - merged.metaBox.y),
      1
    )
  }
  return { height: box.y + box.h + mergedSpace, bubble: box }
}
