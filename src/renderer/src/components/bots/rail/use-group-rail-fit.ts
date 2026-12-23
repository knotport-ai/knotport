// What the transcript pane leaves room for: whether the rail fits, and how many ticks.
import { useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { GROUP_RAIL_MAX_TICKS, groupRailTickCapacity } from './group-message-rail-types'

const GROUP_RAIL_MIN_WIDTH_PX = 512

export function useGroupRailFit(scrollRef: React.RefObject<HTMLDivElement | null>): {
  wideEnough: boolean
  /** The transcript is taller than its pane. */
  scrollable: boolean
  maxTicks: number
} {
  const [wideEnough, setWideEnough] = useState(true)
  const [scrollable, setScrollable] = useState(true)
  const [maxTicks, setMaxTicks] = useState(GROUP_RAIL_MAX_TICKS)

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || typeof ResizeObserver === 'undefined') {
      return
    }
    const apply = (width: number, height: number): void => {
      if (width <= 0 || height <= 0) {
        return
      }
      const nextWide = width >= GROUP_RAIL_MIN_WIDTH_PX
      const nextTicks = groupRailTickCapacity(height)
      setWideEnough((prev) => (prev === nextWide ? prev : nextWide))
      setMaxTicks((prev) => (prev === nextTicks ? prev : nextTicks))
    }
    const measureOverflow = (): void => {
      if (element.clientHeight > 0) {
        setScrollable(element.scrollHeight > element.clientHeight + 1)
      }
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries.find((entry) => entry.target === element)?.contentRect
      flushSync(() => {
        if (rect) {
          apply(rect.width, rect.height)
        }
        measureOverflow()
      })
    })
    observer.observe(element)
    // Messages grow the content, not the scroller.
    if (element.firstElementChild) {
      observer.observe(element.firstElementChild)
    }
    measureOverflow()
    return () => observer.disconnect()
  }, [scrollRef])

  return { wideEnough, scrollable, maxTicks }
}
