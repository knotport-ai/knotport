import * as React from 'react'
import { bindScrollContentResizeObservers } from '@/lib/scroll-content-resize-observers'
import { updateScrollFade, type ScrollFadeSpan } from './scroll-fade'

export type ScrollFadeOptions = {
  /** How wide a fade gets, in pixels. */
  width?: number
  /** Finds a part of the row that must never fade, such as a selected tab held at the edge. */
  keepClear?: (scroller: HTMLElement) => ScrollFadeSpan | null
}

/**
 * Fades each edge of a sideways scroller that has more past it, following its scrolling, its size and
 * its content. For an element another component renders; `ScrollFadeContainer` is the plain one.
 */
export function useScrollFade<T extends HTMLElement>({
  width,
  keepClear
}: ScrollFadeOptions = {}): {
  ref: React.RefObject<T | null>
  onScroll: () => void
} {
  const ref = React.useRef<T | null>(null)
  const update = (): void => {
    if (ref.current) {
      updateScrollFade(ref.current, { width, keepClear: keepClear?.(ref.current) })
    }
  }
  const onChange = React.useEffectEvent(update)
  React.useEffect(
    () =>
      ref.current ? bindScrollContentResizeObservers(ref.current, () => onChange()) : undefined,
    []
  )
  // Selecting another item moves what must stay clear without a scroll or a resize.
  React.useLayoutEffect(() => onChange())
  return { ref, onScroll: update }
}
