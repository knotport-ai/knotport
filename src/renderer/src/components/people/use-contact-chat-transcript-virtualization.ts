// Virtualized slot model, pinning, and index-based reveal controller for 1:1 People transcripts.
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
  type ActiveAgentRunView,
  type DirectConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { useVirtualizedRailAdapter } from '../bots/rail/group-message-rail-virtual'
import {
  partitionAnchoredAgentRuns,
  sortTranscriptMessagesChronologically
} from './ChatBotWorkingRow'
import { useTrackedAnchoredRunKeys } from './ChatBotWorkingRunList'
import { isDirectSystemNotice } from './ContactChatBotStatus'
import { useMessageEdit } from './message-edit'

function resolveDirectBotReplyBotId(message: MessageView): string | null {
  return message.senderKind === 'bot' &&
    !isDirectSystemNotice(message) &&
    message.kind !== 'delegation'
    ? (message.senderBotId ?? null)
    : null
}

export function useContactChatTranscriptVirtualization({
  scrollRef,
  stickToBottomRef,
  messages,
  activeRuns,
  resetKey,
  conversation,
  accountId,
  personId,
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
  messages: readonly MessageView[]
  activeRuns: readonly ActiveAgentRunView[]
  resetKey?: string
  conversation: DirectConversationView | null
  accountId: AccountId
  personId: AccountId
  hasMore: boolean
  loadingEarlier: boolean
  onLoadEarlier: () => void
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
  const resolvedResetKey = resetKey ?? conversation?.id ?? personId
  const effectiveActiveRuns = useMemo(
    () => applyEffectiveAgentRunStates(activeRuns, conversation?.botMembers),
    [activeRuns, conversation?.botMembers]
  )
  const { byTriggerMessageKey, bottomRuns, workingOrderByRunId } = useMemo(
    () => partitionAnchoredAgentRuns(visibleMessages, effectiveActiveRuns),
    [visibleMessages, effectiveActiveRuns]
  )
  const allActiveRunIds = useMemo(
    () => new Set(effectiveActiveRuns.map((run) => run.runId)),
    [effectiveActiveRuns]
  )
  const trackedAnchorKeys = useTrackedAnchoredRunKeys(resolvedResetKey, byTriggerMessageKey)
  const lastVisibleMessage = visibleMessages.at(-1) ?? null
  const latestMessageKey = lastVisibleMessage?.clientId ?? null
  const latestMessageBotId = lastVisibleMessage
    ? resolveDirectBotReplyBotId(lastVisibleMessage)
    : null

  const { slots, slotIndexByMessageId } = useMemo(
    () =>
      buildConversationTranscriptSlots({
        messages: visibleMessages,
        accountId,
        isSystemMessage: isDirectSystemNotice,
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
    conversationKey: `direct:${resolvedResetKey}`,
    count: slots.length,
    getItemKey,
    estimateSize,
    pinnedIndexes,
    revealIndex,
    suspendVirtualization: selection.suspendVirtualization
  })

  const { revealMessage, cancelReveal } = useConversationRevealMessage({
    slots,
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
      isVirtualized: () => transcriptWindow.virtualized
    }
    return () => {
      transcriptControlRef.current = null
    }
  }, [revealMessage, transcriptControlRef, transcriptWindow.virtualized])

  const virtualizedRail = useVirtualizedRailAdapter(
    transcriptWindow,
    slotIndexByMessageId,
    revealMessage
  )

  return {
    cancelReveal,
    visibleMessages,
    resolvedResetKey,
    byTriggerMessageKey,
    bottomRuns,
    allActiveRunIds,
    workingOrderByRunId,
    latestMessageKey,
    latestMessageBotId,
    slots,
    transcriptWindow,
    revealMessage,
    virtualizedRail,
    hasActiveSelection: selection.hasActiveSelection
  }
}
