// Where the parts of the page sit while the list folds or opens. The page keeps the layout it has beside a folded list
// for the whole motion; clip-path and transform alone draw it with the list open, so no frame needs a layout.

/** The card laid out beside a folded list, and how much of it the open list takes. */
export type FoldFrame = { left: number; width: number; listWidth: number }

/** Which part of a box keeps its place inside its group: a tab strip its start, a chat its middle. */
export type FoldAlign = 'start' | 'center' | 'end'

export type FoldBox = {
  left: number
  right: number
  /** The group it belongs to; the whole card when there is one group. */
  groupLeft: number
  groupRight: number
  /** Room at the group's start that goes away beside the open list. */
  startRoom?: number
}

/**
 * How far a box moves, and how much of each side its group no longer has room for, with the list fully open.
 * `cardCorner` rounds the top left of a pane that fills the card's own corner.
 */
export type FoldShift = { x: number; clipLeft: number; clipRight: number; cardCorner?: number }

/** Splits share the width in proportion, so any x inside the card scales with it. */
function besideOpenList(x: number, frame: FoldFrame): number {
  const scale = (frame.width - frame.listWidth) / frame.width
  return frame.left + frame.listWidth + (x - frame.left) * scale
}

export function foldShift(box: FoldBox, align: FoldAlign, frame: FoldFrame): FoldShift {
  const groupLeft = besideOpenList(box.groupLeft, frame)
  const groupRight = besideOpenList(box.groupRight, frame)
  const fromStart = groupLeft - box.groupLeft - (box.startRoom ?? 0)
  const fromEnd = groupRight - box.groupRight
  const x = align === 'start' ? fromStart : align === 'end' ? fromEnd : (fromStart + fromEnd) / 2
  return {
    x,
    clipLeft: Math.max(0, groupLeft - (box.left + x)),
    clipRight: Math.max(0, box.right + x - (groupRight - (box.groupRight - box.right)))
  }
}

const px = (value: number): string => `${Math.round(value * 1000) / 1000}px`

/** `open` runs from 0 (folded, at rest) to 1. Every value is linear in it, so all parts keep to one moving edge. */
export function shiftKeyframe(shift: FoldShift, open: number): Keyframe {
  const keyframe: Keyframe = { transform: `translateX(${px(shift.x * open)})` }
  if (shift.cardCorner) {
    keyframe.clipPath = `inset(0px ${px(shift.clipRight * open)} 0px ${px(shift.clipLeft * open)} round ${px(shift.cardCorner)} 0px 0px 0px)`
    return keyframe
  }
  if (shift.clipLeft > 0 || shift.clipRight > 0) {
    // Above and below are left open: a selected tab reaches one pixel into the card.
    keyframe.clipPath = `inset(-8px ${px(shift.clipRight * open)} -8px ${px(shift.clipLeft * open)})`
  }
  return keyframe
}

/** The page, cut at the card's moving edge and rounded with it. */
export function pageKeyframe(
  frame: FoldFrame,
  corners: { top: number; bottom: number },
  open: number
): Keyframe {
  return {
    clipPath: `inset(0px 0px 0px ${px(frame.listWidth * open)} round ${px(corners.top)} 0px 0px ${px(corners.bottom)})`
  }
}

/** A page's own bar above the card, cut at the same edge; its tab reaches one pixel into the card. */
export function topBarKeyframe(frame: FoldFrame, open: number): Keyframe {
  return { clipPath: `inset(0px 0px -8px ${px(frame.listWidth * open)})` }
}

/** The list, uncovered from its left edge as the card moves off it. */
export function listKeyframe(frame: FoldFrame, open: number): Keyframe {
  return { clipPath: `inset(0px ${px(frame.listWidth * (1 - open))} 0px 0px)` }
}

// Past the card's soft shadow on every side.
const SHADOW_ROOM = 40
// A straight stretch of card between its corners and the seam, so the shadow is even where the two pieces meet.
const SEAM_ROOM = 48

/**
 * The card's own surface in two pieces, so its left corners and shadow travel whole. The cap is a copy of the left
 * end that slides; the rest stands still, cut at the seam where the cap ends.
 */
export function capWidth(listWidth: number): number {
  return listWidth + SEAM_ROOM * 2
}

export function capKeyframe(frame: FoldFrame, open: number): Keyframe {
  const x = frame.listWidth * open
  return {
    transform: `translateX(${px(x)})`,
    clipPath: `inset(-${SHADOW_ROOM}px ${px(SEAM_ROOM + x)} -${SHADOW_ROOM}px -${SHADOW_ROOM}px)`
  }
}

export function restOfCardKeyframe(frame: FoldFrame): Keyframe {
  return {
    clipPath: `inset(-${SHADOW_ROOM}px -${SHADOW_ROOM}px -${SHADOW_ROOM}px ${px(frame.listWidth + SEAM_ROOM)})`
  }
}
