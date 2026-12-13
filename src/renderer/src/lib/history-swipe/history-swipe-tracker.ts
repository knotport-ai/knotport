import type { HistorySwipeDirection } from '../../../../shared/history-swipe/history-swipe-events'

/** Combined travel before the axis locks, so a jittery start can't pick a direction. */
export const HISTORY_SWIPE_DECIDE_DISTANCE = 12
/** Horizontal travel must beat vertical travel by this factor, or the gesture stays a scroll. */
export const HISTORY_SWIPE_AXIS_RATIO = 1.4
/** Horizontal travel (px of wheel delta) that moves the indicator all the way in. */
export const HISTORY_SWIPE_TRAVEL = 240
/** Releasing at or past this progress navigates. */
export const HISTORY_SWIPE_COMMIT_PROGRESS = 0.5
/** A release moving this fast (px/ms) toward the edge navigates from a shorter swipe. */
export const HISTORY_SWIPE_FLICK_VELOCITY = 0.5
export const HISTORY_SWIPE_FLICK_MIN_PROGRESS = 0.1
/** Release velocity is the movement in this window before the fingers last moved. */
export const HISTORY_SWIPE_VELOCITY_WINDOW_MS = 80
/** Lifting this long after the last movement is a release at rest. */
export const HISTORY_SWIPE_REST_MS = 100

export type HistorySwipeWheelSample = {
  deltaX: number
  deltaY: number
  /** Same clock as the release time (event.timeStamp / performance.now()). */
  time: number
  /** Modifier or non-pixel wheel: never a page swipe. */
  nonSwipe?: boolean
}

export type HistorySwipeStep =
  /** The axis just locked horizontal; the caller may still reject the gesture with `ignore()`. */
  | { kind: 'lock'; direction: HistorySwipeDirection; progress: number }
  | { kind: 'progress'; direction: HistorySwipeDirection; progress: number }

export type HistorySwipeRelease = { kind: 'commit' | 'cancel'; direction: HistorySwipeDirection }

type TrackerState =
  | { kind: 'idle' }
  | { kind: 'pending'; sumX: number; sumY: number }
  | { kind: 'ignored' }
  | {
      kind: 'tracking'
      direction: HistorySwipeDirection
      distance: number
      // Directed deltas within the velocity window before the latest one, oldest first.
      recent: { time: number; delta: number }[]
    }

/** Toward the back edge is a negative deltaX: fingers moving right, as with natural scrolling. */
function directedDelta(direction: HistorySwipeDirection, deltaX: number): number {
  return direction === 'back' ? -deltaX : deltaX
}

/**
 * One trackpad gesture from finger down to lift: locks the axis, measures how far the indicator
 * has come, and decides on lift whether to navigate. Pure arithmetic, no DOM.
 */
export class HistorySwipeTracker {
  private state: TrackerState = { kind: 'idle' }

  get active(): boolean {
    return this.state.kind === 'pending' || this.state.kind === 'tracking'
  }

  begin(): void {
    this.state = { kind: 'pending', sumX: 0, sumY: 0 }
  }

  /** Rejects the current gesture (ignored surface, unavailable view); later wheels are scrolls. */
  ignore(): void {
    if (this.state.kind !== 'idle') {
      this.state = { kind: 'ignored' }
    }
  }

  cancel(): void {
    this.state = { kind: 'idle' }
  }

  wheel(sample: HistorySwipeWheelSample): HistorySwipeStep | null {
    const state = this.state
    if (state.kind === 'pending') {
      if (sample.nonSwipe) {
        this.state = { kind: 'ignored' }
        return null
      }
      state.sumX += sample.deltaX
      state.sumY += sample.deltaY
      const x = Math.abs(state.sumX)
      const y = Math.abs(state.sumY)
      if (x + y < HISTORY_SWIPE_DECIDE_DISTANCE) {
        return null
      }
      if (x <= y * HISTORY_SWIPE_AXIS_RATIO) {
        this.state = { kind: 'ignored' }
        return null
      }
      const direction: HistorySwipeDirection = state.sumX < 0 ? 'back' : 'forward'
      const distance = Math.min(HISTORY_SWIPE_TRAVEL, x)
      this.state = {
        kind: 'tracking',
        direction,
        distance,
        recent: [{ time: sample.time, delta: x }]
      }
      return { kind: 'lock', direction, progress: distance / HISTORY_SWIPE_TRAVEL }
    }
    if (state.kind !== 'tracking' || sample.nonSwipe) {
      return null
    }
    // Once locked, vertical movement no longer matters and the direction never flips.
    const delta = directedDelta(state.direction, sample.deltaX)
    state.distance = Math.min(HISTORY_SWIPE_TRAVEL, Math.max(0, state.distance + delta))
    state.recent.push({ time: sample.time, delta })
    const cutoff = sample.time - HISTORY_SWIPE_VELOCITY_WINDOW_MS
    while (state.recent.length > 0 && state.recent[0].time < cutoff) {
      state.recent.shift()
    }
    return {
      kind: 'progress',
      direction: state.direction,
      progress: state.distance / HISTORY_SWIPE_TRAVEL
    }
  }

  /** Fingers lifted at `time`: navigate past half way or on a flick toward the edge. */
  release(time: number): HistorySwipeRelease | null {
    const state = this.state
    this.state = { kind: 'idle' }
    if (state.kind !== 'tracking') {
      return null
    }
    const progress = state.distance / HISTORY_SWIPE_TRAVEL
    // Anchored at the last movement, not the lift, so a late lift message can't hide a flick.
    const last = state.recent.at(-1)
    let recentDelta = 0
    if (last && time - last.time <= HISTORY_SWIPE_REST_MS) {
      for (const entry of state.recent) {
        recentDelta += entry.delta
      }
    }
    const velocity = recentDelta / HISTORY_SWIPE_VELOCITY_WINDOW_MS
    const commit =
      velocity > -HISTORY_SWIPE_FLICK_VELOCITY &&
      (progress >= HISTORY_SWIPE_COMMIT_PROGRESS ||
        (velocity >= HISTORY_SWIPE_FLICK_VELOCITY && progress >= HISTORY_SWIPE_FLICK_MIN_PROGRESS))
    return { kind: commit ? 'commit' : 'cancel', direction: state.direction }
  }
}
