import { describe, expect, it } from 'vitest'
import {
  timelineLandingTop,
  timelineOffsets,
  timelineReadingIndex,
  timelineScrollTopFor
} from './timeline-offsets'

const box = { scrollTop: 0, scrollHeight: 2000, clientHeight: 500 }
const offsets = timelineOffsets([0, 300, 900, 1500, 1900], 0)

describe('timeline offsets', () => {
  it('spreads rows of unknown place over the gap around them', () => {
    expect([...timelineOffsets([0, null, null, 300], 0)]).toEqual([0, 100, 200, 300])
    expect([...timelineOffsets([null, null, 40, 200], 2)]).toEqual([-1, -1, 0, 200])
  })

  it('keeps the place of a first one that stands well below the top', () => {
    const below = timelineOffsets([null, 700, 1500], 1)
    expect([...below]).toEqual([-1, 700, 1500])
    // Above it the reader is still in the replies to the one that is not loaded.
    expect(timelineReadingIndex(below, box)).toBe(0)
    expect(timelineLandingTop(below, 1, box)).toBe(525)
    expect(timelineReadingIndex(below, { ...box, scrollTop: 525 })).toBe(1)
  })

  it('reads the first message at the top and the last at the end', () => {
    expect(timelineReadingIndex(offsets, box)).toBe(0)
    expect(timelineReadingIndex(offsets, { ...box, scrollTop: 1500 })).toBe(4)
    expect(timelineReadingIndex(offsets, { ...box, scrollHeight: 500 })).toBe(4)
  })

  it('reads the message a jump landed on, for every message', () => {
    for (const index of offsets.keys()) {
      const scrollTop = timelineLandingTop(offsets, index, box)
      expect(timelineReadingIndex(offsets, { ...box, scrollTop })).toBe(index)
    }
  })

  it('scrubs evenly between messages and reaches both ends', () => {
    expect(timelineScrollTopFor(offsets, 0, box)).toBe(0)
    expect(timelineScrollTopFor(offsets, 4, box)).toBe(1500)
    expect(timelineScrollTopFor(offsets, 1.5, box)).toBe(450)
  })
})
