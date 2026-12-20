// Virtualized slot model, pinning, and index-based reveal controller for UnifiedGroupChat transcripts.
import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import {
  buildConversationTranscriptSlots,
  collectConversationPinnedSlotIndexes,
  useConversationRevealMessage,
  useConversationSelectionPin,
  useConversationTranscriptWindow,
  type ConversationTranscriptControl
} from '@/lib/list-interaction/chat-transcript-window'
import { applyEffectiveAgentRunStates } from '../../../../shared/conversations/agent-run-state'
import {
  isBotInviteRequestMessage,
  type EndedAgentRunView,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  partitionAnchoredAgentRuns,
  sortTranscriptMessagesChronologically
} from '../people/ChatBotWorkingRow'
import { useTrackedAnchoredRunKeys } from '../people/ChatBotWorkingRunList'
import { useMessageEdit } from '../people/message-edit'
import { useReconciledAgentRuns } from '../people/use-reconciled-agent-runs'
import type { VirtualizedGroupRailAdapter } from './rail/use-group-message-rail'
import type { UnifiedGroupAgentRunView } from './UnifiedGroupChatParts'

export function isGroupSystemOrEventMessage(message: MessageView): boolean {
  return (
    message.kind === 'event' ||
    message.senderKind === 'system' ||
    typeof message.metadata?.event === 'string'
  )
}

export function resolveGroupBotReplyBotId(message: MessageView): string | null {
  return message.senderKind === 'bot' && !isGroupSystemOrEventMessage(message)
    ? (message.senderBotId ?? null)
    : null
}

export function useUnifiedGroupTranscriptVirtualization({
  scrollRef,
  stickToBottomRef,
  group,
  accountId,
  messages,
  activeRuns,
  endedRuns,
  reconcileKey,
  hasMore,
  loadingEarlier,
  onLoadEarlier,
  highlightedMessageId,
  activeFindMessageId,
  quotedMessageId,
  onHighlightMessage,
  transcriptControlRef
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.MutableRefObject<boolean>
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  activeRuns: readonly UnifiedGroupAgentRunView[]
  endedRuns: readonly EndedAgentRunView[]
  reconcileKey?: string
  hasMore: boolean
  loadingEarlier: boolean
  onLoadEarlier?: () => void
  highlightedMessageId?: string | null
  activeFindMessageId?: string | null
  quotedMessageId?: string | null
  onHighlightMessage?: (messageId: string) => void
  transcriptControlRef?: React.MutableRefObject<ConversationTranscriptControl | null>
}) {
  const edit = useMessageEdit()
  const [revealIndex, setRevealIndex] = useState(-1)

  const visibleMessages = useMemo(
    () =>
      sortTranscriptMessagesChronologically(
        messages.filter((message) => !isBotInviteRequestMessage(message))
      ),
    [messages]
  )
  const resolvedResetKey = reconcileKey ?? group.id
  const effectiveActiveRuns = useMemo(
    () => applyEffectiveAgentRunStates(activeRuns, group.botMembers),
    [activeRuns, group.botMembers]
  )
  const reconciledRuns = useReconciledAgentRuns(
    resolvedResetKey,
    effectiveActiveRuns,
    visibleMessages,
    endedRuns
  )
  const { byTriggerMessageKey, bottomRuns, workingOrderByRunId } = useMemo(
    () => partitionAnchoredAgentRuns(visibleMessages, reconciledRuns),
    [visibleMessages, reconciledRuns]
  )
  const allActiveRunIds = useMemo(
    () => new Set(reconciledRuns.map((run) => run.runId)),
    [reconciledRuns]
  )
  const trackedAnchorKeys = useTrackedAnchoredRunKeys(resolvedResetKey, byTriggerMessageKey)
  const lastVisibleMessage = visibleMessages.at(-1) ?? null
  const latestMessageKey = lastVisibleMessage?.clientId ?? null
  const latestMessageBotId = lastVisibleMessage
    ? resolveGroupBotReplyBotId(lastVisibleMessage)
    : null

  const { slots, slotIndexByMessageId } = useMemo(
    () =>
      buildConversationTranscriptSlots({
        messages: visibleMessages,
        accountId,
        isSystemMessage: isGroupSystemOrEventMessage,
        trackedAnchorKeys,
        hasBottomRuns: bottomRuns.length > 0
      }),
    [accountId, bottomRuns.length, trackedAnchorKeys, visibleMessages]
  )

  const selection = useConversationSelectionPin(
    scrollRef,
    slotIndexByMessageId,
    slots.length >= 150
  )

  const pinnedIndexes = useMemo(() => {
    const base = collectConversationPinnedSlotIndexes({
      slots,
      slotIndexByMessageId,
      highlightedMessageId,
      activeFindMessageId,
      quotedMessageId,
      editingMessageId: edit?.target?.clientId ?? null
    })
    return selection.selectionPinned.length > 0 ? [...base, ...selection.selectionPinned] : base
  }, [
    activeFindMessageId,
    edit?.target?.clientId,
    highlightedMessageId,
    quotedMessageId,
    selection.selectionPinned,
    slotIndexByMessageId,
    slots
  ])

  const getItemKey = useCallback((index: number) => slots[index]?.key ?? String(index), [slots])
  const estimateSize = useCallback((index: number) => slots[index]?.estimatedHeight ?? 80, [slots])

  const transcriptWindow = useConversationTranscriptWindow({
    scrollRef,
    conversationKey: `group:${resolvedResetKey}`,
    count: slots.length,
    getItemKey,
    estimateSize,
    pinnedIndexes,
    revealIndex,
    suspendVirtualization: selection.suspendVirtualization
  })

  const revealMessage = useConversationRevealMessage({
    slotIndexByMessageId,
    scrollRef,
    stickToBottomRef,
    virtualized: transcriptWindow.virtualized,
    hasMore,
    loadingEarlier,
    loadEarlier: onLoadEarlier,
    settleRevealIndex: transcriptWindow.settleRevealIndex,
    onRevealIndexChange: setRevealIndex,
    onHighlightMessage
  })

  useLayoutEffect(() => {
    if (!transcriptControlRef) {
      return
    }
    transcriptControlRef.current = {
      revealMessage,
      scrollToEnd: transcriptWindow.scrollToEnd,
      isVirtualized: () => transcriptWindow.virtualized
    }
    return () => {
      transcriptControlRef.current = null
    }
  }, [
    revealMessage,
    transcriptControlRef,
    transcriptWindow.scrollToEnd,
    transcriptWindow.virtualized
  ])

  const virtualizedRail = useMemo<VirtualizedGroupRailAdapter | null>(
    () =>
      transcriptWindow.virtualized
        ? {
            slotIndexByMessageId,
            getOffsetForIndex: transcriptWindow.getOffsetForIndex,
            revealMessage
          }
        : null,
    [
      revealMessage,
      slotIndexByMessageId,
      transcriptWindow.getOffsetForIndex,
      transcriptWindow.virtualized
    ]
  )

  return {
    visibleMessages,
    resolvedResetKey,
    reconciledRuns,
    byTriggerMessageKey,
    bottomRuns,
    allActiveRunIds,
    workingOrderByRunId,
    trackedAnchorKeys,
    latestMessageKey,
    latestMessageBotId,
    slots,
    transcriptWindow,
    revealMessage,
    virtualizedRail
  }
}
