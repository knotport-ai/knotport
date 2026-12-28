import { expect, it } from 'vitest'
import {
  anchoredKeyframe,
  capKeyframe,
  capWidth,
  cornerSquareAt,
  foldShift,
  foldStops,
  listKeyframe,
  restOfCardKeyframe,
  shiftKeyframe,
  squaringCorner,
  type FoldFrame
} from './sidebar-fold-geometry'

// A 1000px card beside a 50px rail; the open list takes 200 of it.
const frame: FoldFrame = { left: 50, width: 1000, listWidth: 200 }
const whole = { left: 50, right: 1050, groupLeft: 50, groupRight: 1050 }

const inset = (keyframe: Keyframe): number[] =>
  String(keyframe.clipPath)
    .match(/-?[\d.]+px/g)!
    .map(Number.parseFloat)

it('moves a page to where the open list leaves it', () => {
  expect(foldShift(whole, 'start', frame)).toEqual({ x: 200, clipLeft: 0, clipRight: 200 })
  expect(foldShift(whole, 'center', frame)).toEqual({ x: 100, clipLeft: 100, clipRight: 100 })
  expect(foldShift(whole, 'end', frame).x).toBe(0)
})

it('puts the first tab on the edge of the card, over the room the header had', () => {
  const tabs = { left: 150, right: 900, groupLeft: 50, groupRight: 1050, startRoom: 110 }
  // 150 less the header's 100 and the 10px inset the tab gives up beside the list.
  expect(150 + 10 + foldShift(tabs, 'start', frame).x).toBe(250)
})

it('keeps two groups apart at the line between them', () => {
  const left = { left: 50, right: 550, groupLeft: 50, groupRight: 550 }
  const right = { left: 550, right: 1050, groupLeft: 550, groupRight: 1050 }
  const first = foldShift(left, 'start', frame)
  const second = foldShift(right, 'start', frame)
  expect(550 + first.x - first.clipRight).toBe(650)
  expect(550 + second.x + second.clipLeft).toBe(650)
})

it('draws everything in place with the list folded', () => {
  const shift = foldShift(whole, 'center', frame)
  expect(shiftKeyframe(shift, 0)).toMatchObject({ transform: 'translateX(0px)' })
})

it('carries an anchored box without touching the transform it was dragged or slid in with', () => {
  expect(anchoredKeyframe({ x: -100 }, 0.5)).toEqual({ translate: '-50px' })
  expect(anchoredKeyframe({ x: -100 }, 0)).toEqual({ translate: '0px' })
})

it('cuts the start of a header where its end begins, from the moment they meet', () => {
  const start = { x: 100, approach: 200, room: 50 }
  // How far past its place beside the end the box reaches, less what is cut off it.
  for (const open of [0, 0.25, 0.6, 1]) {
    const { clipPath } = anchoredKeyframe(start, open)
    const cut = Number.parseFloat(String(clipPath).split(' ')[1]!)
    expect(start.approach * open - start.room - Math.max(0, cut)).toBeLessThanOrEqual(0)
    expect(cut > 0).toBe(open > 0.25)
  }
  expect(anchoredKeyframe({ ...start, room: 200 }, 1)).toEqual({ translate: '100px' })
})

it('uncovers the list to just under the card, with the header above it', () => {
  for (const open of [0, 0.3, 1]) {
    const { clipPath } = listKeyframe(frame, open)
    expect(clipPath).toMatch(/^inset\(calc\(-1 \* var\(--app-header-height\)\) /)
    const right = Number.parseFloat(String(clipPath).split(')) ')[1]!)
    // The list lies over the page's folded box, so its uncovered part ends at the card's moving edge.
    expect(frame.listWidth - right - frame.listWidth * open).toBeCloseTo(1)
  }
})

it('ends the sliding corner of the card where the rest of it begins, all the way', () => {
  const rest = inset(restOfCardKeyframe(frame))[3]
  for (const open of [0, 0.3, 1]) {
    const cap = capKeyframe(frame, () => 14, open)
    const x = Number.parseFloat(String(cap.transform).slice('translateX('.length))
    expect(x + capWidth(frame.listWidth) - inset(cap)[1]).toBeCloseTo(rest)
  }
})

it('squares the corner before the shoulder of the first tab can touch it', () => {
  const [tabRoom, shoulder, radius] = [110, 10, 14]
  const squareAt = cornerSquareAt(tabRoom, shoulder)
  const corner = squaringCorner(radius, squareAt)
  for (const open of [0, 0.25, 0.5, 0.75, squareAt, 1]) {
    // How far the shoulder still is from the card's edge, where the curve of the corner starts.
    const gap = tabRoom * (1 - open) - shoulder
    expect(corner(open)).toBeLessThanOrEqual(Math.max(0, gap) + 1e-9)
  }
  expect(corner(0)).toBe(radius)
  expect(corner(1)).toBe(0)
})

it('takes the whole motion to square a corner the shoulder already touches', () => {
  expect(cornerSquareAt(10, 10)).toBe(1)
  expect(cornerSquareAt(6, 10)).toBe(1)
})

it('adds a stop where the corner turns square, only when the motion passes it', () => {
  expect(foldStops(0, 1, null).map(({ open }) => open)).toEqual([0, 1])
  expect(foldStops(0, 1, 0.8).map(({ open }) => open)).toEqual([0, 0.8, 1])
  expect(foldStops(0.5, 0, 0.8).map(({ open }) => open)).toEqual([0.5, 0])
  expect(foldStops(0.8, 1, 0.8).map(({ open }) => open)).toEqual([0.8, 1])
  const back = foldStops(1, 0.6, 0.8)
  expect(back.map(({ open }) => open)).toEqual([1, 0.8, 0.6])
  expect(back[1]!.offset).toBeCloseTo(0.5)
  expect(back[2]!.offset).toBe(1)
})

it('leaves the offsets of a motion that goes nowhere to the browser', () => {
  expect(foldStops(0.4, 0.4, 0.8)).toEqual([
    { open: 0.4, offset: null },
    { open: 0.4, offset: null }
  ])
})
