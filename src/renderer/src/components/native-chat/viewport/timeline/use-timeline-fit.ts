import { useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'

/** Below this the drum and its preview would cover the transcript, so neither shows. */
export const TIMELINE_MIN_PANE_WIDTH_PX = 512

/** Whether the pane is wide enough for the drum. Its gutter depends on this alone, so messages
 *  arriving never shift the text. */
export function useTimelineFit(scrollRef: React.RefObject<HTMLElement | null>): boolean {
  const [fits, setFits] = useState(true)
  // Measured before paint: the gutter would otherwise move the transcript after it was drawn.
  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return
    }
    const measure = (): void => {
      // A hidden pane has no width to judge by.
      if (element.clientWidth > 0) {
        setFits(element.clientWidth >= TIMELINE_MIN_PANE_WIDTH_PX)
      }
    }
    measure()
    const observer = new ResizeObserver(() => flushSync(measure))
    observer.observe(element)
    return () => observer.disconnect()
  }, [scrollRef])
  return fits
}
