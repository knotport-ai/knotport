import { useCallback, useLayoutEffect, useRef } from 'react'
import type { MessageView } from '../../../../shared/conversations/chat-view'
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
