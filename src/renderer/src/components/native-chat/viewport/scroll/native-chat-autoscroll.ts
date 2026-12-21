import { SCROLL_FOLLOW_THRESHOLD_PX } from '@/lib/list-interaction/use-scroll-follow'

export type ScrollGeometry = {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export function geometryOf(element: HTMLElement): ScrollGeometry {
  return {
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight
  }
}

export function hasMeasurableViewport(element: HTMLElement | null): element is HTMLElement {
  return element !== null && element.clientHeight > 0
}

/** Hide the jump affordance while the latest output is still nearby. */
export const NATIVE_CHAT_BOTTOM_THRESHOLD_PX = 48

export function distanceFromBottom(geometry: ScrollGeometry): number {
  return Math.max(0, geometry.scrollHeight - geometry.clientHeight - geometry.scrollTop)
}

export function isNearBottom(
  geometry: ScrollGeometry,
  threshold: number = NATIVE_CHAT_BOTTOM_THRESHOLD_PX
): boolean {
  return distanceFromBottom(geometry) <= threshold
}

export const NATIVE_CHAT_FOLLOW_REARM_PX = SCROLL_FOLLOW_THRESHOLD_PX

/** A reader input that can move the transcript, reduced to what decides following. */
export type ReaderGesture =
  | { kind: 'wheel'; deltaY: number; zoom: boolean }
  | { kind: 'touch-drag' }
  | { kind: 'scrollbar-press' }
  | { kind: 'content-press' }
  | { kind: 'key'; key: string; shift?: boolean }

const KEYS_AWAY_FROM_END = new Set(['PageUp', 'Home', 'ArrowUp'])
const KEYS_TOWARD_END = new Set(['PageDown', 'End', 'ArrowDown'])

/** The direction a gesture scrolls: -1 up, 1 down, 0 when it does not scroll. */
export function readerGestureDirection(gesture: ReaderGesture): -1 | 0 | 1 {
  if (gesture.kind === 'wheel') {
    return gesture.zoom || gesture.deltaY === 0 ? 0 : gesture.deltaY < 0 ? -1 : 1
  }
  if (gesture.kind === 'key') {
    if (gesture.key === ' ') {
      return gesture.shift ? -1 : 1
    }
    return KEYS_AWAY_FROM_END.has(gesture.key) ? -1 : KEYS_TOWARD_END.has(gesture.key) ? 1 : 0
  }
  return 0
}

/** Gestures that cannot leave the tail must not strand a following view without a scroll event. */
export function readerGestureLeavesEnd(gesture: ReaderGesture, geometry: ScrollGeometry): boolean {
  const contentAbove = geometry.scrollTop > 0
  const awayFromEnd = !isNearBottom(geometry, NATIVE_CHAT_FOLLOW_REARM_PX)
  switch (gesture.kind) {
    case 'wheel':
      return readerGestureDirection(gesture) < 0 && contentAbove
    case 'scrollbar-press':
      return contentAbove
    // A touch's direction is not observable; it leaves once its drag has carried the view away.
    case 'touch-drag':
    case 'content-press':
      return awayFromEnd
    case 'key': {
      const direction = readerGestureDirection(gesture)
      return direction < 0 ? contentAbove : direction > 0 && awayFromEnd
    }
  }
}
