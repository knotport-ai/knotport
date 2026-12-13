import { describe, expect, it } from 'vitest'
import { HistorySwipeTracker } from './history-swipe-tracker'

// Feeds equal wheel deltas every 8 ms (a 120 Hz trackpad) and returns the last time used.
function drag(
  tracker: HistorySwipeTracker,
  deltaX: number,
  deltaY: number,
  count: number,
  start = 0,
  every = 8
): number {
  let time = start
  for (let index = 0; index < count; index++) {
    time = start + index * every
    tracker.wheel({ deltaX, deltaY, time })
  }
  return time
}

describe('direction lock', () => {
  it('leaves a mostly vertical scroll alone for the rest of the gesture', () => {
    const tracker = new HistorySwipeTracker()
    tracker.begin()
    expect(tracker.wheel({ deltaX: -4, deltaY: 6, time: 0 })).toBeNull()
    expect(tracker.wheel({ deltaX: -4, deltaY: 6, time: 8 })).toBeNull()
    // Turning sideways later does not make it a page swipe.
    const end = drag(tracker, -40, 0, 10, 16)
    expect(tracker.release(end)).toBeNull()
  })

  it('needs horizontal travel to beat vertical by 1.4 to lock', () => {
    const tied = new HistorySwipeTracker()
    tied.begin()
    expect(tied.wheel({ deltaX: 14, deltaY: 10, time: 0 })).toBeNull()
    expect(tied.release(8)).toBeNull()

    const sideways = new HistorySwipeTracker()
    sideways.begin()
    expect(sideways.wheel({ deltaX: 15, deltaY: 10, time: 0 })).toEqual({
      kind: 'lock',
      direction: 'forward',
      progress: 15 / 240
    })
  })

  it('waits for 12px of travel before choosing an axis', () => {
    const tracker = new HistorySwipeTracker()
    tracker.begin()
    expect(tracker.wheel({ deltaX: -5, deltaY: 1, time: 0 })).toBeNull()
    expect(tracker.wheel({ deltaX: -5, deltaY: 0, time: 8 })).toBeNull()
    expect(tracker.wheel({ deltaX: -2, deltaY: 0, time: 16 })?.kind).toBe('lock')
  })

  it('maps fingers moving right (negative deltaX) to back', () => {
    const tracker = new HistorySwipeTracker()
    tracker.begin()
    expect(tracker.wheel({ deltaX: -20, deltaY: 0, time: 0 })).toMatchObject({
      kind: 'lock',
      direction: 'back'
    })
  })

  it('never flips direction and ignores vertical movement once locked', () => {
    const tracker = new HistorySwipeTracker()
    tracker.begin()
    tracker.wheel({ deltaX: -60, deltaY: 0, time: 0 })
    expect(tracker.wheel({ deltaX: 0, deltaY: 200, time: 8 })).toEqual({
      kind: 'progress',
      direction: 'back',
      progress: 60 / 240
    })
    // Swinging far the other way stops at the start instead of arming forward.
    expect(tracker.wheel({ deltaX: 300, deltaY: 0, time: 16 })).toEqual({
      kind: 'progress',
      direction: 'back',
      progress: 0
    })
    expect(tracker.release(400)).toEqual({ kind: 'cancel', direction: 'back' })
  })

  it('treats a modifier or line-mode wheel at the start as a non-swipe', () => {
    const tracker = new HistorySwipeTracker()
    tracker.begin()
    expect(tracker.wheel({ deltaX: -30, deltaY: 0, time: 0, nonSwipe: true })).toBeNull()
    const end = drag(tracker, -30, 0, 10, 8)
    expect(tracker.release(end)).toBeNull()
  })
})

describe('release threshold', () => {
  it('navigates only past half of the travel when released at rest', () => {
    const short = new HistorySwipeTracker()
    short.begin()
    // 119px, then the fingers rest for 200 ms before lifting.
    const shortEnd = drag(short, 7, 0, 17)
    expect(short.release(shortEnd + 200)).toEqual({ kind: 'cancel', direction: 'forward' })

    const half = new HistorySwipeTracker()
    half.begin()
    const halfEnd = drag(half, 8, 0, 15)
    expect(half.release(halfEnd + 200)).toEqual({ kind: 'commit', direction: 'forward' })
  })

  it('navigates from a short fast flick but not from the same distance dragged slowly', () => {
    const flick = new HistorySwipeTracker()
    flick.begin()
    // 48px within the last 80 ms before lift.
    const flickEnd = drag(flick, -12, 0, 4)
    expect(flick.release(flickEnd + 4)).toEqual({ kind: 'commit', direction: 'back' })

    const slow = new HistorySwipeTracker()
    slow.begin()
    // 48px over 600 ms.
    const slowEnd = drag(slow, -2, 0, 24, 0, 25)
    expect(slow.release(slowEnd + 4)).toEqual({ kind: 'cancel', direction: 'back' })
  })

  it('still counts a flick whose lift arrives late, but not a lift after resting', () => {
    const late = new HistorySwipeTracker()
    late.begin()
    const lateEnd = drag(late, -12, 0, 4)
    expect(late.release(lateEnd + 90)).toEqual({ kind: 'commit', direction: 'back' })

    const rested = new HistorySwipeTracker()
    rested.begin()
    const restedEnd = drag(rested, -12, 0, 4)
    expect(rested.release(restedEnd + 120)).toEqual({ kind: 'cancel', direction: 'back' })
  })

  it('cancels a swipe flung back toward the start even past half way', () => {
    const tracker = new HistorySwipeTracker()
    tracker.begin()
    let time = drag(tracker, -10, 0, 20)
    // A pause, then quickly back by 60px: still at 140px, but moving away from the edge.
    time = drag(tracker, 15, 0, 4, time + 100)
    expect(tracker.release(time + 4)).toEqual({ kind: 'cancel', direction: 'back' })
  })

  it('does nothing on lift when the gesture never locked or was ignored', () => {
    const undecided = new HistorySwipeTracker()
    undecided.begin()
    undecided.wheel({ deltaX: -4, deltaY: 0, time: 0 })
    expect(undecided.release(8)).toBeNull()

    const ignored = new HistorySwipeTracker()
    ignored.begin()
    ignored.wheel({ deltaX: -200, deltaY: 0, time: 0 })
    ignored.ignore()
    expect(ignored.release(8)).toBeNull()
  })
})
