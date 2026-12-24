import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useAppStore } from '@/store/index'
import { playSidebarFold, type SidebarFold } from './play-sidebar-fold'
import {
  onSidebarFoldSettled,
  setSidebarFoldMotion,
  settleSidebarFold,
  useSidebarRoom
} from './sidebar-room'
import { viewHasSidebar } from './status-strip-shown'

function canPlay(frame: HTMLElement | null): frame is HTMLElement {
  return (
    frame !== null &&
    typeof frame.animate === 'function' &&
    document.visibilityState === 'visible' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
    viewHasSidebar(useAppStore.getState().activeView) &&
    // The lifted sheet belongs to the window, not the card.
    !frame.hasAttribute('data-peek-open')
  )
}

/** Plays the list folding and opening over one fixed layout (sidebar-room.ts). */
export function useSidebarFoldMotion(frameRef: RefObject<HTMLElement | null>): void {
  const room = useSidebarRoom()
  const foldRef = useRef<SidebarFold | null>(null)
  // A fold starts in the commit that gives the page the list's room.
  const pendingRef = useRef(false)

  useEffect(() => {
    const stop = (): void => {
      foldRef.current?.stop()
      foldRef.current = null
      pendingRef.current = false
    }
    setSidebarFoldMotion((open) => {
      const frame = frameRef.current
      if (!canPlay(frame)) {
        return false
      }
      if (foldRef.current) {
        foldRef.current.turn(open)
        return true
      }
      if (open) {
        // Closed and reopened before the page took the room: nothing has moved.
        foldRef.current = pendingRef.current
          ? null
          : playSidebarFold(frame, true, settleSidebarFold)
        return foldRef.current !== null
      }
      pendingRef.current = true
      return true
    })
    const offSettled = onSidebarFoldSettled(() => {
      // Open, the motion's last frame holds until the page is laid out beside the list (below).
      if (!useAppStore.getState().sidebarOpen) {
        stop()
      }
    })
    return () => {
      setSidebarFoldMotion(null)
      settleSidebarFold()
      offSettled()
      stop()
    }
  }, [frameRef])

  useLayoutEffect(() => {
    if (room) {
      foldRef.current?.stop()
      foldRef.current = null
      pendingRef.current = false
    } else if (pendingRef.current) {
      pendingRef.current = false
      foldRef.current = frameRef.current
        ? playSidebarFold(frameRef.current, false, settleSidebarFold)
        : null
      if (!foldRef.current) {
        settleSidebarFold()
      }
    }
  }, [frameRef, room])
}
