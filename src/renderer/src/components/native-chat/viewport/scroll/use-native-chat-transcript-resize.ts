import { useAppStore } from '@/store'
import { sidebarReadingAnchor } from './native-chat-sidebar-anchor'
import { useCallback, useEffect, useRef, type RefObject } from 'react'

export function useNativeChatReaderResize({
  scrollRef,
  isVisibleRef,
  isAlignPending,
  restoreScrollOffset,
  followingRef
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  isVisibleRef: RefObject<boolean>
  isAlignPending: () => boolean
  restoreScrollOffset: (offset: number) => void
  followingRef: RefObject<boolean>
}) {
  const resize = useRef<() => void>(() => {})
  useEffect(() => {
    const element = scrollRef.current
    if (!element) {
      return
    }
    let anchor: ReturnType<typeof sidebarReadingAnchor> = null
    let width = 0
    let settling = 0
    function release(): void {
      window.clearTimeout(settling)
      settling = 0
      anchor = null
    }
    const unsubscribe = useAppStore.subscribe((state, previous) => {
      if (
        state.sidebarOpen === previous.sidebarOpen ||
        !isVisibleRef.current ||
        followingRef.current
      ) {
        return
      }
      // Reuse the same character on reversal, even after the line wraps at a different word.
      const delta = anchor?.()
      if (delta == null || Math.abs(delta) > 0.5) {
        anchor = sidebarReadingAnchor(element)
      }
      width = element.clientWidth
      window.clearTimeout(settling)
      // The page changes width once: at the start of a fold, or as the 210ms opening ends. Keep only a
      // passive bookmark for a later inverse wrap while the same text is still in place.
      settling = window.setTimeout(() => {
        settling = 0
      }, 500)
    })
    const input = new AbortController()
    for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
      element.addEventListener(event, release, {
        capture: true,
        passive: true,
        signal: input.signal
      })
    }
    resize.current = () => {
      if (!isVisibleRef.current || followingRef.current || isAlignPending()) {
        release()
      } else if (settling && anchor && element.clientWidth !== width) {
        width = element.clientWidth
        const delta = anchor()
        if (delta !== null && Math.abs(delta) > 0.5) {
          restoreScrollOffset(element.scrollTop + delta)
        }
      }
    }
    return () => {
      resize.current = () => {}
      unsubscribe()
      input.abort()
      release()
    }
  }, [scrollRef, isVisibleRef, isAlignPending, restoreScrollOffset, followingRef])
  return useCallback(() => resize.current(), [])
}
