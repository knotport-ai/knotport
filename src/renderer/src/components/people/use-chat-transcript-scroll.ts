import { useCallback, useLayoutEffect, useRef, useState } from 'react'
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
  scrollOnInitial = false
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.RefObject<boolean>
  prependAnchorRef?: React.RefObject<number | null>
  messages: readonly MessageView[]
  activeRuns: readonly ReconcilableAgentRun[]
  scrollOnInitial?: boolean
}): void {
  const lastTailKeyRef = useRef<string | null>(null)

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) {
      return
    }
    if (prependAnchorRef && prependAnchorRef.current !== null) {
      const delta = scroller.scrollHeight - prependAnchorRef.current
      prependAnchorRef.current = null
      if (delta > 0) {
        scroller.scrollTop += delta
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
    scroller.scrollTop = scroller.scrollHeight
  }, [activeRuns, messages, prependAnchorRef, scrollOnInitial, scrollRef, stickToBottomRef])
}

/** Mount with the scroll box, including when the first message replaces an empty state. */
export function useChatTranscriptResize(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  stickToBottomRef: React.RefObject<boolean>
): void {
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const content = scroller?.firstElementChild
    if (!scroller || !content || typeof ResizeObserver === 'undefined') {
      return
    }

    // The viewport shrinks as the composer grows. Message layout can also change after
    // paint (images, streamed text, or a collapsing progress row) without a new tail ID.
    const observer = new ResizeObserver(() => {
      if (scrollRef.current !== scroller || !stickToBottomRef.current || !scroller.clientHeight) {
        return
      }
      const bottom = scroller.scrollHeight - scroller.clientHeight
      if (bottom > scroller.scrollTop) {
        scroller.scrollTop = bottom
      }
    })
    observer.observe(scroller)
    observer.observe(content)
    return () => observer.disconnect()
  }, [scrollRef, stickToBottomRef])
}

/** Jump to latest for People and Group transcripts: each scroll decides whether the reader still
 *  follows the end; a jump glides back to the newest message and follows again on the way down. */
export function useChatTranscriptJumpToLatest(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  stickToBottomRef: React.RefObject<boolean>
): {
  showJump: boolean
  onScroll: (scroller: HTMLElement) => void
  jumpToLatest: () => void
} {
  const [showJump, setShowJump] = useState(false)
  // Set while a jump glides down: its passing frames are not the reader leaving the end.
  const jumpingRef = useRef(false)
  const lastScrollTopRef = useRef(0)

  const onScroll = useCallback(
    (scroller: HTMLElement) => {
      const geometry = geometryOf(scroller)
      const movedUp = geometry.scrollTop < lastScrollTopRef.current
      lastScrollTopRef.current = geometry.scrollTop
      const atEnd = isNearBottom(geometry)
      // Arriving ends a jump; moving up, or another scroll (the group rail) letting go of the end,
      // takes over mid-glide.
      if (atEnd || movedUp || !stickToBottomRef.current) {
        jumpingRef.current = false
      }
      stickToBottomRef.current = jumpingRef.current || atEnd
      setShowJump(shouldShowJumpToLatest(stickToBottomRef.current, geometry))
    },
    [stickToBottomRef]
  )

  const jumpToLatest = useCallback(() => {
    const scroller = scrollRef.current
    if (!scroller) {
      return
    }
    // Following now lets messages that land mid-glide pin the view to the new end.
    stickToBottomRef.current = true
    setShowJump(false)
    const top = scroller.scrollHeight - scroller.clientHeight
    if (top <= scroller.scrollTop) {
      return
    }
    jumpingRef.current = true
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top, behavior: motionSafeScrollBehavior() })
    } else {
      scroller.scrollTop = top
    }
  }, [scrollRef, stickToBottomRef])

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
