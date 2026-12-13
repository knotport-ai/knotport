/** Renderer → main: the gesture setting, so main watches trackpad phases only while it is on. */
export const HISTORY_SWIPE_ENABLE_CHANNEL = 'history-swipe:enable'
/** Main → renderer: trackpad phases and legacy swipes for the main window. */
export const HISTORY_SWIPE_EVENT_CHANNEL = 'history-swipe:event'

export type HistorySwipeDirection = 'back' | 'forward'

export type HistorySwipeEvent =
  /** Main watches this window's trackpad phases (gesture on, window shown, native monitor running). */
  | { kind: 'armed'; armed: boolean }
  /** Fingers started a scroll on the trackpad. */
  | { kind: 'begin' }
  /** Fingers left the trackpad `ageMs` before main sent this; momentum that follows is not part of the gesture. */
  | { kind: 'lift'; ageMs?: number }
  | { kind: 'cancel' }
  /** macOS legacy page swipe (three fingers); x/y are window content coordinates of the pointer. */
  | { kind: 'flick'; direction: HistorySwipeDirection; x: number; y: number }

export function parseHistorySwipeEvent(value: unknown): HistorySwipeEvent | null {
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    return null
  }
  switch (value.kind) {
    case 'armed':
      return 'armed' in value && typeof value.armed === 'boolean'
        ? { kind: 'armed', armed: value.armed }
        : null
    case 'begin':
    case 'cancel':
      return { kind: value.kind }
    case 'lift':
      return 'ageMs' in value &&
        typeof value.ageMs === 'number' &&
        Number.isFinite(value.ageMs) &&
        value.ageMs >= 0
        ? { kind: 'lift', ageMs: value.ageMs }
        : { kind: 'lift' }
    case 'flick':
      return 'direction' in value &&
        (value.direction === 'back' || value.direction === 'forward') &&
        'x' in value &&
        typeof value.x === 'number' &&
        Number.isFinite(value.x) &&
        'y' in value &&
        typeof value.y === 'number' &&
        Number.isFinite(value.y)
        ? { kind: 'flick', direction: value.direction, x: value.x, y: value.y }
        : null
    default:
      return null
  }
}
