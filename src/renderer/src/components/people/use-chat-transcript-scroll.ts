import { useCallback, useLayoutEffect } from 'react'
import { scrollEnd, useScrollFollow } from '@/lib/list-interaction/use-scroll-follow'
import { useTranscriptInteractionAnchor } from '../native-chat/viewport/scroll/use-transcript-interaction-anchor'
import type { ProgrammaticScrollMarks } from '@/lib/list-interaction/virtualized-scrolling/programmatic-scroll-marks'
import type { MessageView } from '../../../../shared/conversations/chat-view'

export function useConversationScroll(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  followingRef: React.RefObject<boolean>,
  threadKey: string,
  onChange?: (following: boolean) => void,
  marks?: ProgrammaticScrollMarks,
  cancelReveal?: () => void
) {
  const { preserve, reset, endRoom } = useTranscriptInteractionAnchor(
    scrollRef,
    threadKey,
    true,
    followingRef
  )
  const follow = useScrollFollow({
    scrollRef,
    followingRef,
    threadKey,
    onChange,
    beforeAlign: preserve,
    endRoom,
    isProgrammaticScroll: (event, viewport) =>
      marks?.consume(event, viewport.scrollTop, scrollEnd(viewport)) ?? false
  })
  const resumeFollow = follow.resume
  const resume = useCallback(() => {
    cancelReveal?.()
    reset()
    resumeFollow()
  }, [cancelReveal, reset, resumeFollow])
  const resumeFollowAfterCommit = follow.resumeAfterCommit
  const resumeAfterCommit = useCallback(() => {
    cancelReveal?.()
    reset()
    resumeFollowAfterCommit()
  }, [cancelReveal, reset, resumeFollowAfterCommit])
  const { pause } = follow
  /** The timeline drum is about to move the transcript: moving back stops following. */
  const beforeTimelineScroll = useCallback(
    (delta: number) => {
      if (delta < 0) {
        pause()
      }
    },
    [pause]
  )
  return { ...follow, resume, resumeAfterCommit, beforeTimelineScroll }
}

/** Keep the reader's offset when earlier pages are prepended to an unwindowed transcript. */
export function useConversationPrependAnchor(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  prependAnchorRef: React.RefObject<number | null>,
  messages: readonly MessageView[],
  virtualized: boolean,
  loadingEarlier: boolean
) {
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const previousHeight = prependAnchorRef.current
    if (!scroller || previousHeight === null || loadingEarlier) {
      return
    }
    prependAnchorRef.current = null
    if (!virtualized) {
      const delta = scroller.scrollHeight - previousHeight
      if (delta > 0) {
        scroller.scrollTop += delta
      }
    }
  }, [loadingEarlier, messages, prependAnchorRef, scrollRef, virtualized])
}

export function useAnchoredLoadEarlier(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  prependAnchorRef: React.RefObject<number | null>,
  loadEarlier: () => void
): () => void {
  return useCallback(() => {
    if (scrollRef.current && prependAnchorRef.current === null) {
      prependAnchorRef.current = scrollRef.current.scrollHeight
    }
    loadEarlier()
  }, [loadEarlier, prependAnchorRef, scrollRef])
}
