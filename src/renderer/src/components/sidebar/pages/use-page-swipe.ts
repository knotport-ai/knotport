import { useEffect, type RefObject } from 'react'
import type { SidebarPagesController } from './sidebar-pages-controller'

/** Passing this much of a page mid-swipe turns it without waiting for the fingers to lift. */
const LIVE_THRESHOLD = 0.3
/** A trackpad reports no lift, so a swipe ends after this long without movement. */
const SWIPE_END_MS = 90
/** Momentum left over from a finished swipe is ignored until the wheel falls quiet this long. */
const MOMENTUM_QUIET_MS = 120

/** Two fingers sideways turn the page 1:1; the lists keep their own vertical scroll. */
export function usePageSwipe(
  hostRef: RefObject<HTMLElement | null>,
  controllerRef: RefObject<SidebarPagesController | null>,
  land: (page: number) => void
): void {
  useEffect(() => {
    const host = hostRef.current
    if (!host) {
      return
    }
    let end: number | undefined
    let coasting = false
    let lastSize = 0
    const finish = (threshold?: number): void => {
      const controller = controllerRef.current
      if (controller?.isDragging()) {
        land(controller.dragLanding(threshold))
      }
    }
    const onWheel = (event: WheelEvent): void => {
      const controller = controllerRef.current
      const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.2
      if (!controller || event.ctrlKey || (!sideways && !controller.isDragging() && !coasting)) {
        return
      }
      event.preventDefault()
      window.clearTimeout(end)
      const size = Math.abs(event.deltaX)
      // Momentum only fades; a delta that grows again is a new swipe.
      if (coasting && size > lastSize * 1.6 && size > 12) {
        coasting = false
      }
      lastSize = size
      if (coasting) {
        end = window.setTimeout(() => {
          coasting = false
        }, MOMENTUM_QUIET_MS)
        return
      }
      const travelled = controller.dragBy(event.deltaX / Math.max(1, host.clientWidth))
      if (Math.abs(travelled) > LIVE_THRESHOLD) {
        finish(LIVE_THRESHOLD)
        coasting = true
        end = window.setTimeout(() => {
          coasting = false
        }, MOMENTUM_QUIET_MS)
        return
      }
      end = window.setTimeout(() => finish(), SWIPE_END_MS)
    }
    host.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.clearTimeout(end)
      host.removeEventListener('wheel', onWheel)
    }
  }, [controllerRef, hostRef, land])
}
