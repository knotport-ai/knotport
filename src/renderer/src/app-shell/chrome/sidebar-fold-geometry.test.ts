import { expect, it } from 'vitest'
import {
  capKeyframe,
  capWidth,
  foldShift,
  restOfCardKeyframe,
  shiftKeyframe,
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

it('ends the sliding corner of the card where the rest of it begins, all the way', () => {
  const rest = inset(restOfCardKeyframe(frame))[3]
  for (const open of [0, 0.3, 1]) {
    const cap = capKeyframe(frame, open)
    const x = Number.parseFloat(String(cap.transform).slice('translateX('.length))
    expect(x + capWidth(frame.listWidth) - inset(cap)[1]).toBeCloseTo(rest)
  }
})
