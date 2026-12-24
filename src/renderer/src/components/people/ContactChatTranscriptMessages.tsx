// Plain (not windowed) transcript of a 1:1 People chat, drawn from the same slots as the windowed one.
import { useMemo } from 'react'
import { buildConversationTranscriptSlots } from '@/lib/list-interaction/chat-transcript-window'
import type { Bot } from '../../../../shared/bot-types'
import { applyEffectiveAgentRunStates } from '../../../../shared/conversations/agent-run-state'
import {
  isBotInviteRequestMessage,
  type ActiveAgentRunView,
  type ClientMessageId,
  type DirectConversationView,
  type MessageView,
  type RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import {
  partitionAnchoredAgentRuns,
  sortTranscriptMessagesChronologically
} from './ChatBotWorkingRow'
import { useTrackedAnchoredRunKeys } from './ChatBotWorkingRunList'
import { isDirectSystemNotice, resolveDirectBotReplyBotId } from './ContactChatBotStatus'
import { ContactChatVirtualizedList } from './ContactChatVirtualizedList'
import type { MentionLabelHint } from './message-mention-segments'
import type { ContactView } from './people-view-model'
import { useStableRowHandlers } from './use-stable-row-handlers'

export function ContactChatTranscriptMessages({
  messages,
  activeRuns,
  resetKey,
  conversation,
  ownBots,
  accountId,
  person,
  delegations,
  mentionHints,
  highlightedMessageId = null,
  anchoredDiscussionsByMessageId,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
  onJumpToMessage,
  onOpenDiscussionThread,
  onRetry,
  onEdit,
  onDiscard,
  onReply
}: {
  messages: readonly MessageView[]
  activeRuns: readonly ActiveAgentRunView[]
  resetKey?: string
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
  mentionHints: readonly MentionLabelHint[]
  highlightedMessageId?: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  selectionMode?: boolean
  selectedIds?: ReadonlySet<string>
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onRetry: RetryUnsentMessage
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply: (message: MessageView) => void
}): React.JSX.Element {
  const rowHandlers = useStableRowHandlers({
    onToggleSelect,
    onJumpToMessage,
    onOpenDiscussionThread,
    onRetry,
    onEdit,
    onDiscard,
    onReply
  })
  const visibleMessages = useMemo(
    () =>
      sortTranscriptMessagesChronologically(
        messages.filter((message) => !isBotInviteRequestMessage(message))
      ),
    [messages]
  )
  const resolvedResetKey = resetKey ?? conversation?.id ?? person.id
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
  const { slots } = useMemo(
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
  const forwardAvatarDirectory = useMemo<ForwardedAvatarDirectory>(
    () => ({
      localBots: ownBots,
      groupBots: conversation?.botMembers,
      people: [{ id: person.id, name: person.name, face: person.face }]
    }),
    [conversation?.botMembers, ownBots, person.face, person.id, person.name]
  )
  return (
    <ContactChatVirtualizedList
      slots={slots}
      virtualized={false}
      visibleMessages={visibleMessages}
      byTriggerMessageKey={byTriggerMessageKey}
      bottomRuns={bottomRuns}
      allActiveRunIds={allActiveRunIds}
      workingOrderByRunId={workingOrderByRunId}
      resolvedResetKey={resolvedResetKey}
      latestMessageKey={latestMessageKey}
      latestMessageBotId={latestMessageBotId}
      conversation={conversation}
      ownBots={ownBots}
      accountId={accountId}
      person={person}
      delegations={delegations}
      forwardAvatarDirectory={forwardAvatarDirectory}
      mentionHints={mentionHints}
      highlightedMessageId={highlightedMessageId}
      anchoredDiscussionsByMessageId={anchoredDiscussionsByMessageId}
      selectionMode={selectionMode}
      selectedIds={selectedIds}
      rowHandlers={rowHandlers}
    />
  )
}
