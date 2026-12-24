// Slot renderer for 1:1 People transcripts, windowed once they reach CONVERSATION_VIRTUALIZE_MIN_ROWS.
import { Fragment, memo } from 'react'
import type { VirtualItem } from '@tanstack/react-virtual'
import type { ConversationTranscriptSlot } from '@/lib/list-interaction/chat-transcript-window'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ActiveAgentRunView,
  ClientMessageId,
  DirectConversationView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import { ChatDateDivider } from './chat-date-divider'
import { resolveAnchoredAdjacentBotReply } from './ChatBotWorkingRow'
import { MessageBurst } from './burst/MessageBurst'
import {
  ContactChatActiveRuns,
  isDirectSystemNotice,
  resolveDirectBotMessageMeta,
  resolveDirectBotReplyBotId
} from './ContactChatBotStatus'
import { ContactChatDelegationRow } from './ContactChatDelegationRow'
import { ContactChatMessageRow } from './ContactChatMessageRow'
import { renderDirectSystemNotice } from './ContactChatSystemNotice'
import type { MentionLabelHint } from './message-mention-segments'
import type { ContactView } from './people-view-model'

const EMPTY_ACTIVE_RUNS: readonly ActiveAgentRunView[] = []
const NO_VIRTUAL_ITEMS: readonly VirtualItem[] = []

export const ContactChatVirtualizedList = memo(function ContactChatVirtualizedList({
  slots,
  virtualized = true,
  virtualItems = NO_VIRTUAL_ITEMS,
  totalSize = 0,
  measureElement,
  visibleMessages,
  byTriggerMessageKey,
  bottomRuns,
  allActiveRunIds,
  workingOrderByRunId,
  resolvedResetKey,
  latestMessageKey,
  latestMessageBotId,
  conversation,
  ownBots,
  accountId,
  person,
  delegations,
  forwardAvatarDirectory,
  mentionHints,
  highlightedMessageId,
  anchoredDiscussionsByMessageId,
  selectionMode,
  selectedIds,
  rowHandlers
}: {
  slots: readonly ConversationTranscriptSlot[]
  virtualized?: boolean
  virtualItems?: readonly VirtualItem[]
  totalSize?: number
  measureElement?: (node: Element | null) => void
  visibleMessages: readonly MessageView[]
  byTriggerMessageKey: ReadonlyMap<string, readonly ActiveAgentRunView[]>
  bottomRuns: readonly ActiveAgentRunView[]
  allActiveRunIds: ReadonlySet<string>
  workingOrderByRunId: ReadonlyMap<string, number>
  resolvedResetKey: string
  latestMessageKey: string | null
  latestMessageBotId: string | null
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
  forwardAvatarDirectory: ForwardedAvatarDirectory
  mentionHints: readonly MentionLabelHint[]
  highlightedMessageId: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  selectionMode: boolean
  selectedIds?: ReadonlySet<string>
  rowHandlers: {
    onToggleSelect?: (messageId: string, shift?: boolean) => void
    onJumpToMessage?: (messageId: string) => void
    onOpenDiscussionThread?: (threadId: string) => void
    onRetry: RetryUnsentMessage
    onEdit?: (message: MessageView) => void
    onDiscard: (clientId: ClientMessageId) => void
    onReply?: (message: MessageView) => void
  }
}): React.JSX.Element {
  const t = useTranslate()

  const renderSlot = (slot: ConversationTranscriptSlot): React.JSX.Element => {
    if (slot.kind === 'date-divider') {
      return <ChatDateDivider iso={slot.iso} />
    }
    if (slot.kind === 'bottom-runs') {
      return (
        <ContactChatActiveRuns
          activeRuns={bottomRuns}
          resetKey={resolvedResetKey}
          latestMessageKey={latestMessageKey}
          latestMessageBotId={latestMessageBotId}
          allActiveRunIds={allActiveRunIds}
          queueOrderByRunId={workingOrderByRunId}
          conversation={conversation}
          ownBots={ownBots}
          accountId={accountId}
          person={person}
        />
      )
    }
    if (slot.kind === 'anchored-runs') {
      const anchoredRuns =
        byTriggerMessageKey.get(slot.triggerMessage.clientId) ?? EMPTY_ACTIVE_RUNS
      const adjacentReply = resolveAnchoredAdjacentBotReply(
        visibleMessages,
        slot.triggerMessageIndex,
        {
          isSystemOrEvent: isDirectSystemNotice,
          getMessageKey: (m) => m.clientId,
          getBotReplyBotId: resolveDirectBotReplyBotId
        }
      )
      return (
        <ContactChatActiveRuns
          activeRuns={anchoredRuns}
          resetKey={resolvedResetKey}
          latestMessageKey={adjacentReply?.replyKey ?? null}
          latestMessageBotId={adjacentReply?.replyBotId ?? null}
          allActiveRunIds={allActiveRunIds}
          queueOrderByRunId={workingOrderByRunId}
          listDataAttribute="data-anchored-agent-runs"
          listDataAttributeValue={slot.triggerMessage.serverId ?? slot.triggerMessage.clientId}
          offlineAlign={slot.isOwn ? 'right' : 'bubble'}
          conversation={conversation}
          ownBots={ownBots}
          accountId={accountId}
          person={person}
        />
      )
    }
    if (slot.isSystem) {
      return (
        <div
          data-contact-system-notice={slot.message.clientId}
          className="my-3 flex items-center justify-center px-4 text-center text-2xs text-muted-foreground"
        >
          {renderDirectSystemNotice({
            message: slot.message,
            conversation,
            ownBots,
            accountId,
            person,
            t
          })}
        </div>
      )
    }
    if (slot.message.kind === 'delegation') {
      return (
        <ContactChatDelegationRow
          message={slot.message}
          conversation={conversation}
          accountId={accountId}
          person={person}
          delegations={delegations}
        />
      )
    }
    const botMeta = slot.isBot
      ? resolveDirectBotMessageMeta({
          message: slot.message,
          conversation,
          ownBots,
          accountId,
          person,
          t
        })
      : null
    const lastPart = (slot.parts?.length ?? 1) - 1
    const renderRow = (message: MessageView, index: number): React.JSX.Element => (
      <ContactChatMessageRow
        key={message.clientId}
        message={message}
        latest={message.clientId === latestMessageKey}
        isOwn={slot.isOwn}
        showHeader={slot.showHeader && index === 0}
        continuesGroup={index < lastPart || slot.continuesGroup}
        person={botMeta ? { name: botMeta.botName, face: person.face } : person}
        senderBadge={botMeta?.senderBadge ?? null}
        customAvatar={botMeta?.customAvatar}
        senderAvatarDescriptor={botMeta?.avatarDescriptor}
        forwardAvatarDirectory={forwardAvatarDirectory}
        mentionHints={mentionHints}
        highlighted={highlightedMessageId === message.clientId}
        anchoredDiscussion={anchoredDiscussionsByMessageId?.get(message.clientId) ?? null}
        selectionMode={selectionMode}
        selected={Boolean(selectedIds?.has(message.clientId))}
        virtualized={virtualized}
        onToggleSelect={rowHandlers.onToggleSelect}
        onJumpToMessage={rowHandlers.onJumpToMessage}
        onOpenDiscussionThread={rowHandlers.onOpenDiscussionThread}
        onRetry={rowHandlers.onRetry}
        onEdit={rowHandlers.onEdit}
        onDiscard={rowHandlers.onDiscard}
        onReply={rowHandlers.onReply}
      />
    )
    return slot.parts ? (
      <MessageBurst
        parts={slot.parts}
        isOwn={slot.isOwn}
        showHeader={slot.showHeader}
        continuesGroup={slot.continuesGroup}
        person={person}
        mentionHints={mentionHints}
        latestMessageKey={latestMessageKey}
        highlightedMessageId={highlightedMessageId}
        selectionMode={selectionMode}
        keepOpen={slot.parts.some((part) => anchoredDiscussionsByMessageId?.has(part.clientId))}
        renderRow={renderRow}
      />
    ) : (
      renderRow(slot.message, 0)
    )
  }

  if (!virtualized) {
    return (
      <>
        {slots.map((slot) => (
          <Fragment key={slot.key}>{renderSlot(slot)}</Fragment>
        ))}
      </>
    )
  }

  return (
    <div
      role="log"
      aria-live="off"
      data-virtualized-transcript="true"
      style={{ height: `${totalSize}px`, position: 'relative', width: '100%' }}
    >
      {virtualItems.map((virtualItem) => {
        const slot = slots[virtualItem.index]
        if (!slot) {
          return null
        }
        return (
          <div
            key={slot.key}
            ref={measureElement}
            data-index={virtualItem.index}
            aria-setsize={slots.length}
            aria-posinset={virtualItem.index + 1}
            className="flow-root"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              contain: 'layout style',
              transform: `translateY(${virtualItem.start}px)`
            }}
          >
            {renderSlot(slot)}
          </div>
        )
      })}
    </div>
  )
})
