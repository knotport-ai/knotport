// Shared bottom-pinning scroll keeper for 1:1 DM and Group chat transcripts.
// Snaps synchronously before paint on Bot/peer replies and active run updates so there is no
// visible scroll bounce, while smoothly scrolling only when the viewer sends a new human message.
import { useCallback, useLayoutEffect, useRef } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ReconcilableAgentRun } from './use-reconciled-agent-runs'

export function useChatTranscriptAutoScroll({
  scrollRef,
  stickToBottomRef,
  prependAnchorRef,
  messages,
  activeRuns,
  accountId,
  scrollOnInitial = false
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.RefObject<boolean>
  prependAnchorRef?: React.RefObject<number | null>
  messages: readonly MessageView[]
  activeRuns: readonly ReconcilableAgentRun[]
  accountId: AccountId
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
    const isOwnHumanTail =
      prevTailKey !== null &&
      tail !== undefined &&
      tail.senderKind !== 'bot' &&
      tail.senderKind !== 'system' &&
      tail.senderId === accountId &&
      !prevTailKey.startsWith(`${tail.clientId}:`)
    if (isOwnHumanTail && typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({
        top: scroller.scrollHeight,
        behavior: motionSafeScrollBehavior()
      })
    } else {
      scroller.scrollTop = scroller.scrollHeight
    }
  }, [
    accountId,
    activeRuns,
    messages,
    prependAnchorRef,
    scrollOnInitial,
    scrollRef,
    stickToBottomRef
  ])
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
