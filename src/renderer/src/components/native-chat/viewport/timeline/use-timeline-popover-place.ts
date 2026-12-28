import { useLayoutEffect, useState } from 'react'

/** From the search button's centre to the popover's right edge, which leaves the drum in view. */
const POPOVER_CLEARANCE_PX = 20

/** Hangs the search popover from the drum's search button, wherever each of them is mounted. Null
 *  without a drum, when the popover keeps its own corner. */
export function useTimelinePopoverPlace(
  popoverRef: React.RefObject<HTMLElement | null>,
  cap: HTMLElement | null
): { top: number; right: number } | null {
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null)
  useLayoutEffect(() => {
    const frame = popoverRef.current?.offsetParent
    if (!cap || !frame) {
      setPlace(null)
      return
    }
    const drum = cap.closest<HTMLElement>('[data-timeline-drum]')
    const measure = (): void => {
      const capBox = cap.getBoundingClientRect()
      const box = frame.getBoundingClientRect()
      // The drum fills its own box. A folding sidebar carries it, and the popover with it, off that box for a moment.
      const drumBox = drum?.offsetParent?.getBoundingClientRect()
      const carried = drum && drumBox ? drum.getBoundingClientRect().right - drumBox.right : 0
      setPlace({
        top: Math.round(capBox.top - box.top) - 1,
        right: Math.round(
          box.right - (capBox.left + capBox.width / 2 - carried) + POPOVER_CLEARANCE_PX
        )
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    if (cap.offsetParent) {
      observer.observe(cap.offsetParent)
    }
    return () => observer.disconnect()
  }, [cap, popoverRef])
  return place
}
