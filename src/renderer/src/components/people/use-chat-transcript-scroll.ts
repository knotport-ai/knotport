import { useTranscriptInteractionAnchor } from '../native-chat/viewport/scroll/use-transcript-interaction-anchor'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import {
  geometryOf,
  isNearBottom,
  shouldShowJumpToLatest
} from '../native-chat/viewport/scroll/native-chat-autoscroll'
import type { ReconcilableAgentRun } from './use-reconciled-agent-runs'

export function useChatTranscriptAutoScroll({
  scrollRef,
  stickToBottomRef,
  prependAnchorRef,
  messages,
  activeRuns,
  scrollOnInitial = false,
  virtualized = false,
  scrollToEnd
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.RefObject<boolean>
  prependAnchorRef?: React.RefObject<number | null>
  messages: readonly MessageView[]
  activeRuns: readonly ReconcilableAgentRun[]
  scrollOnInitial?: boolean
  virtualized?: boolean
  scrollToEnd?: (behavior?: 'auto' | 'smooth') => void
}): void {
  const lastTailKeyRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) {
      return
    }
    if (prependAnchorRef && prependAnchorRef.current !== null) {
      const previousHeight = prependAnchorRef.current
      prependAnchorRef.current = null
      // Virtualized transcripts anchor prepends natively via TanStack `anchorTo: 'end'`.
      if (!virtualized) {
        const delta = scroller.scrollHeight - previousHeight
        if (delta > 0) {
          scroller.scrollTop += delta
        }
      }
      return
    }
    // A failed row is not news: failing, retrying or discarding one must not pull the view down.
    let tail: MessageView | undefined
    let settledCount = 0
    for (const message of messages) {
      if (message.state !== 'failed') {
        tail = message
        settledCount += 1
      }
    }
    const runTailKey = activeRuns.map((r) => `${r.runId}:${r.state}:${r.stepLabel ?? ''}`).join(',')
    const tailKey = `${tail ? `${tail.clientId}:${settledCount}` : 'empty'}|${runTailKey}`
    const prevTailKey = lastTailKeyRef.current
    lastTailKeyRef.current = tailKey
    if ((prevTailKey === null && !scrollOnInitial) || tailKey === prevTailKey) {
      return
    }
    if (!stickToBottomRef.current) {
      return
    }
    // A smooth send emits intermediate scroll events far from the bottom. Those events
    // would turn off following before an immediate reply can be displayed.
    if (virtualized && scrollToEnd) {
      scrollToEnd('auto')
      return
    }
    scroller.scrollTop = scroller.scrollHeight
  }, [
    activeRuns,
    messages,
    prependAnchorRef,
    scrollOnInitial,
    scrollRef,
    scrollToEnd,
    stickToBottomRef,
    virtualized
  ])
}

/** Mount with the scroll box, including when the first message replaces an empty state. */
export function useChatTranscriptResize(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  stickToBottomRef: React.RefObject<boolean>,
  options?: { virtualized?: boolean; scrollToEnd?: (behavior?: 'auto' | 'smooth') => void }
): void {
  const virtualized = options?.virtualized ?? false
  const scrollToEnd = options?.scrollToEnd
  const { preserve } = useTranscriptInteractionAnchor(scrollRef)
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const content = scroller?.firstElementChild
    if (!scroller || !content || typeof ResizeObserver === 'undefined') {
      return
    }

    // The viewport shrinks as the composer grows. Message layout can also change after
    // paint (images, streamed text, or a collapsing progress row) without a new tail ID.
    const observer = new ResizeObserver(() => {
      // Guard against hidden 0x0 resize events (PR #220 Invariant 3).
      if (
        scrollRef.current !== scroller ||
        preserve() ||
        !stickToBottomRef.current ||
        scroller.clientHeight <= 0 ||
        scroller.clientWidth <= 0
      ) {
        return
      }
      const bottom = scroller.scrollHeight - scroller.clientHeight
      if (bottom > scroller.scrollTop) {
        if (virtualized && scrollToEnd) {
          scrollToEnd('auto')
        } else {
          scroller.scrollTop = bottom
        }
      }
    })
    observer.observe(scroller)
    observer.observe(content)
    return () => observer.disconnect()
  }, [preserve, scrollRef, scrollToEnd, stickToBottomRef, virtualized])
}

/** Jump to latest for People and Group transcripts: each scroll decides whether the reader still
 *  follows the end; a jump glides back to the newest message and follows again on the way down. */
export function useChatTranscriptJumpToLatest(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  stickToBottomRef: React.MutableRefObject<boolean>,
  options?: {
    virtualized?: boolean
    scrollToEnd?: (behavior?: 'auto' | 'smooth') => void
    onStickToBottomChange?: (atEnd: boolean) => void
  }
): {
  showJump: boolean
  onScroll: (scroller: HTMLElement) => void
  jumpToLatest: () => void
} {
  const virtualized = options?.virtualized ?? false
  const scrollToEnd = options?.scrollToEnd
  const onStickToBottomChange = options?.onStickToBottomChange
  const [showJump, setShowJump] = useState(false)
  // Set while a jump glides down: its passing frames are not the reader leaving the end.
  const jumpingRef = useRef(false)
  const lastScrollTopRef = useRef(0)
  const lastReportedStickRef = useRef(true)
  const pendingScrollRafRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (pendingScrollRafRef.current !== null) {
        cancelAnimationFrame(pendingScrollRafRef.current)
        pendingScrollRafRef.current = null
      }
    },
    []
  )

  const syncFromScroller = useCallback(
    (scroller: HTMLElement) => {
      if (scroller.clientHeight <= 0) {
        return
      }
      const geometry = geometryOf(scroller)
      const movedUp = geometry.scrollTop < lastScrollTopRef.current
      lastScrollTopRef.current = geometry.scrollTop
      const atEnd = isNearBottom(geometry)
      // Arriving ends a jump; moving up, or another scroll (the group rail) letting go of the end,
      // takes over mid-glide.
      if (atEnd || movedUp || !stickToBottomRef.current) {
        jumpingRef.current = false
      }
      const nextStick = jumpingRef.current || atEnd
      stickToBottomRef.current = nextStick
      if (nextStick !== lastReportedStickRef.current) {
        lastReportedStickRef.current = nextStick
        onStickToBottomChange?.(nextStick)
      }
      setShowJump(shouldShowJumpToLatest(stickToBottomRef.current, geometry))
    },
    [onStickToBottomChange, stickToBottomRef]
  )

  const onScroll = useCallback(
    (scroller: HTMLElement) => {
      if (!virtualized) {
        syncFromScroller(scroller)
        return
      }
      // Coalesce virtualized scroll geometry reads to one rAF so React onScroll never forces layout
      // synchronously right after TanStack Virtual mutates virtual row transforms/heights.
      if (pendingScrollRafRef.current === null) {
        pendingScrollRafRef.current = requestAnimationFrame(() => {
          pendingScrollRafRef.current = null
          const active = scrollRef.current
          if (active) {
            syncFromScroller(active)
          }
        })
      }
    },
    [scrollRef, syncFromScroller, virtualized]
  )

  const jumpToLatest = useCallback(() => {
    const scroller = scrollRef.current
    if (!scroller) {
      return
    }
    // Following now lets messages that land mid-glide pin the view to the new end.
    stickToBottomRef.current = true
    if (!lastReportedStickRef.current) {
      lastReportedStickRef.current = true
      onStickToBottomChange?.(true)
    }
    setShowJump(false)
    const top = scroller.scrollHeight - scroller.clientHeight
    if (top <= scroller.scrollTop) {
      return
    }
    const distance = top - scroller.scrollTop
    const preferred = motionSafeScrollBehavior()
    if (virtualized && scrollToEnd) {
      // Far virtualized jumps span dozens of unmeasured screens; land cleanly via auto, then settle once.
      const behavior: 'auto' | 'smooth' =
        distance > scroller.clientHeight * 3 || preferred !== 'smooth' ? 'auto' : 'smooth'
      jumpingRef.current = behavior === 'smooth'
      scrollToEnd(behavior)
      if (behavior === 'auto') {
        requestAnimationFrame(() => {
          if (stickToBottomRef.current && scrollRef.current === scroller) {
            scrollToEnd('auto')
            scroller.scrollTop = scroller.scrollHeight
          }
        })
      }
      return
    }
    jumpingRef.current = true
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top, behavior: preferred })
    } else {
      scroller.scrollTop = top
    }
  }, [onStickToBottomChange, scrollRef, scrollToEnd, stickToBottomRef, virtualized])

  return { showJump, onScroll, jumpToLatest }
}

export function useAnchoredLoadEarlier(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  prependAnchorRef: React.RefObject<number | null>,
  loadEarlier: () => void
): () => void {
  return useCallback(() => {
    if (scrollRef.current) {
      prependAnchorRef.current = scrollRef.current.scrollHeight
    }
    loadEarlier()
  }, [loadEarlier, prependAnchorRef, scrollRef])
}
