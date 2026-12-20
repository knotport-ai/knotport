import { useAppStore } from '@/store'
import { sidebarReadingAnchor } from './native-chat-sidebar-anchor'
import { useEffect, type RefObject } from 'react'
import { geometryOf, type ScrollGeometry } from './native-chat-autoscroll'

export function useNativeChatTranscriptResize({
  scrollRef,
  contentRef,
  isVisibleRef,
  isAlignPending,
  preserve,
  observeResize,
  restoreScrollOffset,
  followingRef,
  scrollToEndWhenMeasurable,
  syncScrollState
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  contentRef: RefObject<HTMLDivElement | null>
  isVisibleRef: RefObject<boolean>
  isAlignPending: () => boolean
  restoreScrollOffset: (offset: number) => void
  preserve?: () => boolean
  observeResize: (geometry: ScrollGeometry) => void
  followingRef: RefObject<boolean>
  scrollToEndWhenMeasurable: () => void
  syncScrollState: () => ScrollGeometry | null
}) {
  useEffect(() => {
    const element = scrollRef.current
    if (!element || typeof ResizeObserver === 'undefined') {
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
      // Scope writes to the 210ms disclosure and its last measurement. Keep only a
      // passive bookmark for a later inverse wrap while the same text is still in place.
      settling = window.setTimeout(() => {
        settling = 0
      }, 300)
    })
    const input = new AbortController()
    for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
      element.addEventListener(event, release, {
        capture: true,
        passive: true,
        signal: input.signal
      })
    }
    const observer = new ResizeObserver(() => {
      if (!isVisibleRef.current) {
        release()
        return
      }
      observeResize(geometryOf(element))
      if (!followingRef.current && preserve?.()) {
        syncScrollState()
        return
      }
      if (followingRef.current) {
        release()
        scrollToEndWhenMeasurable()
      } else if (settling && isAlignPending()) {
        release()
      } else if (settling && anchor && element.clientWidth !== width) {
        width = element.clientWidth
        const delta = anchor()
        if (delta !== null && Math.abs(delta) > 0.5) {
          restoreScrollOffset(element.scrollTop + delta)
        }
      }
      syncScrollState()
    })
    // Observe content growth as well as viewport reflows; fixed viewport size misses streaming height changes.
    observer.observe(element)
    if (contentRef.current) {
      observer.observe(contentRef.current)
      // Its padded frame's border box too: end room a floating worker pill reserves is padding.
      const frame = contentRef.current.parentElement
      if (frame && frame !== element) {
        observer.observe(frame, { box: 'border-box' })
      }
    }
    return () => {
      observer.disconnect()
      unsubscribe()
      input.abort()
      release()
    }
  }, [
    contentRef,
    scrollRef,
    scrollToEndWhenMeasurable,
    syncScrollState,
    isVisibleRef,
    isAlignPending,
    preserve,
    observeResize,
    restoreScrollOffset,
    followingRef
  ])
}
