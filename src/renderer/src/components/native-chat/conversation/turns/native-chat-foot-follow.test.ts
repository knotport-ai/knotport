import { describe, expect, it } from 'vitest'
import {
  FOOT_FOLLOW_LIMIT_PX,
  footOffsetAfterMove,
  footTargetY,
  stepFootOffset
} from './native-chat-foot-follow'

/** The gap between a printed step and the foot under it. */
const ROW_GAP_PX = 16

describe('the foot line following its place', () => {
  it('eases by 1 - e^(-18 dt)', () => {
    expect(stepFootOffset(10, 1 / 60)).toBeCloseTo(10 * Math.exp(-18 / 60), 10)
    expect(stepFootOffset(-10, 0)).toBe(-10)
    expect(stepFootOffset(0.05, 1 / 60)).toBe(0)
  })

  it('is measured on screen while the transcript follows its end', () => {
    const grown = { contentY: 530, scrollHeight: 900, clientHeight: 400 }
    const before = { contentY: 500, scrollHeight: 870, clientHeight: 400 }
    // Growth above the foot is taken up by the scroll, so the line does not move.
    expect(footTargetY({ ...grown, followingEnd: true })).toBe(
      footTargetY({ ...before, followingEnd: true })
    )
    expect(footTargetY({ ...grown, followingEnd: false })).toBe(530)
  })

  it('never reaches the printed step above it while rows open one after another', () => {
    let place = 100
    let offset = 0
    let drawn = place
    // Three 26px rows with their gap, each opening over 300 ms, straight after one another.
    for (let at = 0; at < 900; at += 1000 / 60) {
      const row = Math.floor(at / 300)
      const share = 1 - (1 - (at % 300) / 300) ** 3
      const next = 100 + (row + share) * (26 + ROW_GAP_PX)
      offset = footOffsetAfterMove(offset, place, next)
      place = next
      expect(Math.abs(offset)).toBeLessThanOrEqual(FOOT_FOLLOW_LIMIT_PX)
      // Its top stays below the step's bottom edge, which is a gap above the foot's place.
      expect(place + offset).toBeGreaterThan(place - ROW_GAP_PX)
      expect(place + offset).toBeGreaterThanOrEqual(drawn - 0.001)
      drawn = place + offset
      offset = stepFootOffset(offset, 1 / 60)
    }
    for (let i = 0; i < 60; i++) {
      offset = stepFootOffset(offset, 1 / 60)
    }
    expect(offset).toBe(0)
  })
})
