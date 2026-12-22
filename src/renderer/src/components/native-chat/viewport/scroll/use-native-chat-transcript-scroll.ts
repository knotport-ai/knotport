import { useTranscriptInteractionAnchor } from './use-transcript-interaction-anchor'
import { useNativeChatViewDisconnect } from '../../pane/ownership/use-native-chat-view-disconnect'
import { useNativeChatReaderReturn } from './use-native-chat-reader-return'
import { useNativeChatReaderResize } from './use-native-chat-transcript-resize'
import { useNativeChatForwardedScroll } from './use-native-chat-forwarded-scroll'

import { useCallback, useLayoutEffect, useRef } from 'react'
import { useScrollFollow } from '@/lib/list-interaction/use-scroll-follow'
import type { UIEventHandler } from 'react'
import { geometryOf, hasMeasurableViewport, type ScrollGeometry } from './native-chat-autoscroll'
import type {
  NativeChatTranscriptScroll,
  NativeChatTranscriptScrollOptions
} from './native-chat-transcript-scroll-types'
import type { NativeChatAlignEdge } from '../virtualization/use-native-chat-viewport-align'

export function useNativeChatTranscriptScroll({
  scrollRef,
  contentRef,
  itemCount,
  layoutRevision,
  isWorking,
  showsTailRow,
  isVisible,
  alignToViewportTop,
  isAlignPending,
  scrollToEnd,
  restoreScrollOffset,
  consumeProgrammaticScroll,
  reconcileReaderScroll,
  onLeaveEnd,
  onReturnToEnd,
  transcriptKey
}: NativeChatTranscriptScrollOptions): NativeChatTranscriptScroll {
  const followingRef = useRef(true)
  const { preserve, reset, endRoom } = useTranscriptInteractionAnchor(
    scrollRef,
    transcriptKey,
    isVisible,
    followingRef
  )
  const previousGeometryRef = useRef<ScrollGeometry | null>(null)
  const readerReturn = useNativeChatReaderReturn(scrollRef, followingRef, previousGeometryRef)
  const { performApplicationScroll, observeVisibility } = readerReturn
  const detachedScrollTopRef = useRef<number | null>(null)
  const isVisibleRef = useRef(isVisible)
  const previousIsVisibleRef = useRef(isVisible)
  const readerResize = useNativeChatReaderResize({
    scrollRef,
    isVisibleRef,
    isAlignPending,
    restoreScrollOffset,
    followingRef
  })
  const leaveEndRef = useRef<() => void>(() => {})
  const leaveForwardedEnd = useCallback(() => leaveEndRef.current(), [])

  const { clearForwardedScroll, observeForwardedMovement, forwardedGesture, deferPinIfForwarding } =
    useNativeChatForwardedScroll({
      scrollRef,
      isVisibleRef,
      followingRef,
      previousGeometryRef,
      isAlignPending,
      performApplicationScroll,
      scrollToEnd,
      reconcileReaderScroll,
      readerLeavesEnd: leaveForwardedEnd
    })

  const { align, resume, resumeAfterCommit, pause, sync, showJump, readerMoved } = useScrollFollow({
    scrollRef,
    contentRef,
    threadKey: transcriptKey,
    active: isVisible,
    followingRef,
    managedInput: true,
    alignOnCommit: false,
    alignEnd: () => performApplicationScroll(scrollToEnd),
    beforeAlign: () => preserve() || deferPinIfForwarding(),
    endRoom,
    onLayout: () => {
      const element = scrollRef.current
      if (isVisibleRef.current && hasMeasurableViewport(element)) {
        readerReturn.observeResize(geometryOf(element))
        readerResize()
      }
    }
  })
  const syncScrollState = useCallback(() => {
    const element = scrollRef.current
    if (isVisibleRef.current && hasMeasurableViewport(element)) {
      detachedScrollTopRef.current = followingRef.current ? null : element.scrollTop
    }
    sync()
  }, [scrollRef, sync])

  const readerLeavesEnd = useCallback(() => {
    clearForwardedScroll()
    pause()
    onLeaveEnd?.()
    // Replace a pending virtualizer target before the browser applies the gesture.
    reconcileReaderScroll(true)
    syncScrollState()
  }, [clearForwardedScroll, onLeaveEnd, pause, reconcileReaderScroll, syncScrollState])
  useLayoutEffect(() => {
    leaveEndRef.current = readerLeavesEnd
  }, [readerLeavesEnd])

  const onScroll = useCallback<UIEventHandler<HTMLDivElement>>(
    (event) => {
      const element = scrollRef.current
      if (!isVisibleRef.current || !hasMeasurableViewport(element)) {
        return
      }
      const geometry = geometryOf(element)
      const programmatic = consumeProgrammaticScroll(event.nativeEvent, previousGeometryRef.current)
      observeForwardedMovement(geometry, programmatic)
      const movedTowardEnd = readerReturn.readerMovedTowardEnd(geometry, programmatic)
      reconcileReaderScroll(false)
      if (!followingRef.current && movedTowardEnd && !isAlignPending() && readerMoved(false)) {
        readerReturn.clearReaderInput()
        onReturnToEnd?.()
      }
      syncScrollState()
    },
    [
      consumeProgrammaticScroll,
      isAlignPending,
      observeForwardedMovement,
      onReturnToEnd,
      readerReturn,
      reconcileReaderScroll,
      readerMoved,
      scrollRef,
      syncScrollState
    ]
  )

  const scrollToBottom = useCallback(
    (reason?: 'send') => {
      clearForwardedScroll()
      reset()
      // A send appends in the same commit. Align its new tail without measuring the old one.
      if (reason === 'send') {
        resumeAfterCommit()
      } else {
        resume()
      }
      onReturnToEnd?.(reason)
    },
    [reset, clearForwardedScroll, onReturnToEnd, resume, resumeAfterCommit]
  )

  const scrollMessageToTop = useCallback(
    (element: HTMLElement, edge?: NativeChatAlignEdge, inset?: number) => {
      clearForwardedScroll()
      pause()
      onLeaveEnd?.()
      reset()
      alignToViewportTop(element, edge, inset)
    },
    [reset, alignToViewportTop, clearForwardedScroll, onLeaveEnd, pause]
  )

  useNativeChatViewDisconnect(() => {
    previousIsVisibleRef.current = isVisibleRef.current = false
    observeVisibility(false, false)
  })

  const committedTranscriptKeyRef = useRef(transcriptKey)
  useLayoutEffect(() => {
    const swapped = committedTranscriptKeyRef.current !== transcriptKey
    committedTranscriptKeyRef.current = transcriptKey
    if (swapped) {
      detachedScrollTopRef.current = null
      previousGeometryRef.current = null
    }
    if (isVisible !== previousIsVisibleRef.current || swapped) {
      clearForwardedScroll()
    }
    const revealed = (isVisible && !previousIsVisibleRef.current) || (isVisible && swapped)
    isVisibleRef.current = isVisible
    previousIsVisibleRef.current = isVisible
    observeVisibility(isVisible, revealed)
    if (!isVisible) {
      return
    }
    if (!followingRef.current) {
      if (revealed) {
        if (detachedScrollTopRef.current !== null) {
          const offset = detachedScrollTopRef.current
          performApplicationScroll(() => restoreScrollOffset(offset))
        }
      }
      syncScrollState()
      return
    }
    align()
  }, [
    clearForwardedScroll,
    isVisible,
    itemCount,
    layoutRevision,
    isWorking,
    performApplicationScroll,
    observeVisibility,
    restoreScrollOffset,
    showsTailRow,
    align,
    syncScrollState,
    transcriptKey
  ])

  return {
    showJump,
    recordReaderScroll: readerReturn.recordReaderScroll,
    onScroll,
    scrollToBottom,
    readerAtEnd: readerReturn.readerAtEnd,
    scrollMessageToTop,
    readerLeavesEnd,
    isFollowingEnd: readerReturn.isFollowingEnd,
    forwardedGesture
  }
}
