import { afterEach, describe, expect, it } from 'vitest'
import {
  fitPeekFrame,
  movePeekFrame,
  PEEK_HEADER_REACH,
  PEEK_MARGIN,
  PEEK_MIN_HEIGHT,
  PEEK_MIN_WIDTH,
  PEEK_SAFE_TOP,
  resizePeekFrame,
  savePeekFrame,
  usePeekFrame,
  type PeekEdge,
  type PeekFrame
} from './peek-frame'

const viewport = { width: 1200, height: 800 }
const start: PeekFrame = { left: 200, top: 100, width: 800, height: 600 }
const right = start.left + start.width
const bottom = start.top + start.height

afterEach(() => usePeekFrame.setState({ saved: null }))

describe('movePeekFrame', () => {
  it('follows the pointer without changing the size', () => {
    expect(movePeekFrame(start, 40, -30, viewport)).toEqual({ ...start, left: 240, top: 70 })
  })

  it('keeps the whole tab strip inside the window in every direction', () => {
    expect(movePeekFrame(start, -9999, -9999, viewport)).toEqual({
      ...start,
      left: PEEK_MARGIN,
      top: PEEK_SAFE_TOP
    })
    expect(movePeekFrame(start, 9999, 9999, viewport)).toEqual({
      ...start,
      left: viewport.width - PEEK_MARGIN - start.width,
      top: viewport.height - PEEK_HEADER_REACH
    })
  })
})

describe('resizePeekFrame', () => {
  it.each<[PeekEdge, PeekFrame]>([
    ['n', { left: 200, top: 120, width: 800, height: 580 }],
    ['s', { left: 200, top: 100, width: 800, height: 620 }],
    ['e', { left: 200, top: 100, width: 810, height: 600 }],
    ['w', { left: 210, top: 100, width: 790, height: 600 }],
    ['ne', { left: 200, top: 120, width: 810, height: 580 }],
    ['nw', { left: 210, top: 120, width: 790, height: 580 }],
    ['se', { left: 200, top: 100, width: 810, height: 620 }],
    ['sw', { left: 210, top: 100, width: 790, height: 620 }]
  ])('moves only the edges %s holds', (edge, expected) => {
    expect(resizePeekFrame(start, edge, 10, 20, viewport)).toEqual(expected)
  })

  it('stops at the minimum size with the opposite corner still', () => {
    expect(resizePeekFrame(start, 'nw', 9999, 9999, viewport)).toEqual({
      left: right - PEEK_MIN_WIDTH,
      top: bottom - PEEK_MIN_HEIGHT,
      width: PEEK_MIN_WIDTH,
      height: PEEK_MIN_HEIGHT
    })
    expect(resizePeekFrame(start, 'se', -9999, -9999, viewport)).toEqual({
      ...start,
      width: PEEK_MIN_WIDTH,
      height: PEEK_MIN_HEIGHT
    })
  })

  it('stops at the window edges with the opposite corner still', () => {
    expect(resizePeekFrame(start, 'nw', -9999, -9999, viewport)).toEqual({
      left: PEEK_MARGIN,
      top: PEEK_SAFE_TOP,
      width: right - PEEK_MARGIN,
      height: bottom - PEEK_SAFE_TOP
    })
    expect(resizePeekFrame(start, 'se', 9999, 9999, viewport)).toEqual({
      ...start,
      width: viewport.width - PEEK_MARGIN - start.left,
      height: viewport.height - PEEK_MARGIN - start.top
    })
  })
})

describe('fitPeekFrame', () => {
  const save = (frame: PeekFrame) => {
    savePeekFrame(frame, viewport)
    return usePeekFrame.getState().saved!
  }

  it('shifts, then shrinks, in a smaller window and restores the frame in a larger one', () => {
    const saved = save(start)
    expect(fitPeekFrame(saved, { width: 900, height: 700 })).toEqual({
      ...start,
      left: 900 - PEEK_MARGIN - start.width,
      top: 700 - PEEK_MARGIN - start.height
    })
    expect(fitPeekFrame(saved, { width: 700, height: 500 })).toEqual({
      left: PEEK_MARGIN,
      top: PEEK_SAFE_TOP,
      width: 700 - PEEK_MARGIN * 2,
      height: 500 - PEEK_SAFE_TOP - PEEK_MARGIN
    })
    expect(fitPeekFrame(saved, viewport)).toEqual(start)
  })

  it('never exceeds a window smaller than the minimum size', () => {
    const fitted = fitPeekFrame(save(start), { width: 300, height: 200 })
    expect(fitted).toEqual({
      left: PEEK_MARGIN,
      top: PEEK_SAFE_TOP,
      width: 300 - PEEK_MARGIN * 2,
      height: 200 - PEEK_SAFE_TOP - PEEK_MARGIN
    })
  })

  it('hides no more of a sheet left hanging below the window when that window gets shorter', () => {
    const lowered = movePeekFrame(start, 0, 300, viewport)
    const saved = save(lowered)
    expect(fitPeekFrame(saved, viewport)).toEqual(lowered)
    const shorter = fitPeekFrame(saved, { width: 1200, height: 700 })
    expect(shorter.top).toBe(lowered.top - 100)
    expect(shorter.height).toBe(lowered.height)
  })
})
