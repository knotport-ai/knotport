// Slot renderer for UnifiedGroupChat transcripts (virtualized >= 150 rows; exact plain DOM < 150 rows).
import { Fragment, memo, useMemo } from 'react'
import type { VirtualItem } from '@tanstack/react-virtual'
import type { ConversationTranscriptSlot } from '@/lib/list-interaction/chat-transcript-window'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { botFaceSeed } from '../../../../shared/bot-avatar'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type {
  ClientMessageId,
  GroupConversationView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { delegationItemNumbers } from '../conversations/delegation-item-numbers'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import type { ForwardedAvatarDescriptor } from '../forward-message/forwarded-message-model'
import { MessageBurst } from '../people/burst/MessageBurst'
import { ChatDateDivider } from '../people/chat-date-divider'
import { resolveAnchoredAdjacentBotReply } from '../people/ChatBotWorkingRow'
import { GroupDiscussionRow } from '../people/delegations/GroupDiscussionRow'
import { useDiscussionLookup } from '../people/delegations/discussion-of-message'
import { ContactChatMessageRow, formatBotOwnerBadge } from '../people/ContactChatMessageRow'
import type { MentionLabelHint } from '../people/message-mention-segments'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import {
  groupBotAvatarSrc,
  groupBotFaceSrc,
  isDisplayableAvatarImageUrl,
  personFaceOf
} from './BotGroupMosaic'
import {
  UnifiedGroupActiveRuns,
  UnifiedGroupEventLine,
  type UnifiedGroupAgentRunView
} from './UnifiedGroupChatParts'

import {
  isGroupSystemOrEventMessage,
  resolveGroupBotReplyBotId
} from './use-unified-group-transcript-virtualization'

const NO_DELEGATIONS: readonly DelegationView[] = []
const EMPTY_GROUP_RUNS: readonly UnifiedGroupAgentRunView[] = []

export const UnifiedGroupVirtualizedList = memo(function UnifiedGroupVirtualizedList({
  slots,
  virtualized = true,
  virtualItems,
  totalSize,
  measureElement,
  group,
  accountId,
  localBots,
  visibleMessages,
  delegations = NO_DELEGATIONS,
  byTriggerMessageKey,
  bottomRuns,
  allActiveRunIds,
  workingOrderByRunId,
  resolvedResetKey,
  latestMessageKey,
  latestMessageBotId,
  forwardAvatarDirectory,
  mentionHints,
  nowMs,
  highlightedMessageId,
  anchoredDiscussionsByMessageId,
  selectionMode,
  selectedIds,
  rowHandlers
}: {
  slots: readonly ConversationTranscriptSlot[]
  virtualized?: boolean
  virtualItems: readonly VirtualItem[]
  totalSize: number
  measureElement: (node: Element | null) => void
  group: GroupConversationView
  accountId: AccountId
  localBots: readonly Bot[]
  visibleMessages: readonly MessageView[]
  delegations?: readonly DelegationView[]
  byTriggerMessageKey: ReadonlyMap<string, readonly UnifiedGroupAgentRunView[]>
  bottomRuns: readonly UnifiedGroupAgentRunView[]
  allActiveRunIds: ReadonlySet<string>
  workingOrderByRunId: ReadonlyMap<string, number>
  resolvedResetKey: string
  latestMessageKey: string | null
  latestMessageBotId: string | null
  forwardAvatarDirectory: ForwardedAvatarDirectory
  mentionHints: readonly MentionLabelHint[]
  nowMs?: number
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
  const discussionOf = useDiscussionLookup(delegations)
  const itemNumbers = useMemo(() => delegationItemNumbers(delegations), [delegations])
  const botMemberById = useMemo(
    () => new Map(group.botMembers.map((bot) => [bot.botId, bot])),
    [group.botMembers]
  )
  const localBotById = useMemo(() => new Map(localBots.map((bot) => [bot.id, bot])), [localBots])
  const personMemberById = useMemo(
    () => new Map(group.members.map((member) => [member.accountId, member])),
    [group.members]
  )

  const renderSlot = (slot: ConversationTranscriptSlot): React.JSX.Element | null => {
    if (slot.kind === 'date-divider') {
      return <ChatDateDivider iso={slot.iso} nowMs={nowMs} />
    }
    if (slot.kind === 'bottom-runs') {
      return (
        <UnifiedGroupActiveRuns
          group={group}
          accountId={accountId}
          localBots={localBots}
          activeRuns={bottomRuns}
          resetKey={resolvedResetKey}
          latestMessageKey={latestMessageKey}
          latestMessageBotId={latestMessageBotId}
          allActiveRunIds={allActiveRunIds}
          queueOrderByRunId={workingOrderByRunId}
        />
      )
    }
    if (slot.kind === 'anchored-runs') {
      const anchoredRuns = byTriggerMessageKey.get(slot.triggerMessage.clientId) ?? EMPTY_GROUP_RUNS
      const adjacentReply = resolveAnchoredAdjacentBotReply(
        visibleMessages,
        slot.triggerMessageIndex,
        {
          isSystemOrEvent: isGroupSystemOrEventMessage,
          getMessageKey: (m) => m.clientId,
          getBotReplyBotId: resolveGroupBotReplyBotId
        }
      )
      return (
        <UnifiedGroupActiveRuns
          group={group}
          accountId={accountId}
          localBots={localBots}
          activeRuns={anchoredRuns}
          resetKey={resolvedResetKey}
          latestMessageKey={adjacentReply?.replyKey ?? null}
          latestMessageBotId={adjacentReply?.replyBotId ?? null}
          allActiveRunIds={allActiveRunIds}
          queueOrderByRunId={workingOrderByRunId}
          listDataAttribute="data-anchored-agent-runs"
          listDataAttributeValue={slot.triggerMessage.serverId ?? slot.triggerMessage.clientId}
          offlineAlign={slot.isOwn ? 'right' : 'bubble'}
        />
      )
    }
    if (slot.isSystem) {
      return <UnifiedGroupEventLine message={slot.message} group={group} />
    }
    const message = slot.message
    const discussion = discussionOf(message)
    if (discussion) {
      return (
        <GroupDiscussionRow
          message={message}
          delegation={discussion}
          number={itemNumbers.get(discussion.id) ?? 0}
          group={group}
          accountId={accountId}
          localBots={localBots}
        />
      )
    }
    const isBot = slot.isBot
    const botMember =
      isBot && message.senderBotId ? botMemberById.get(message.senderBotId) : undefined
    const localBot =
      isBot && message.senderBotId ? localBotById.get(message.senderBotId) : undefined
    const personMember = personMemberById.get(message.senderId)
    const isOwnBot =
      isBot && (botMember?.ownerAccountId === accountId || (!botMember && Boolean(localBot)))
    const ownerName = botMember
      ? personMemberById.get(botMember.ownerAccountId)?.displayName
      : undefined
    const senderName = isBot
      ? (botMember?.displayName ?? localBot?.name ?? 'Bot')
      : personMember?.displayName || message.senderId
    const personFace = personFaceOf(message.senderId, personMember?.avatarUrl ?? null)
    const botUploadedUrl =
      botMember?.avatarDescriptor.source === 'uploaded' &&
      isDisplayableAvatarImageUrl(botMember.avatarDescriptor.uploadedAsset)
        ? botMember.avatarDescriptor.uploadedAsset
        : null
    const senderAvatarDescriptor: ForwardedAvatarDescriptor = isBot
      ? {
          kind: 'bot',
          id: message.senderBotId ?? localBot?.id ?? null,
          seed:
            botMember?.avatarDescriptor.seed?.trim() ||
            (localBot ? botFaceSeed(localBot) : null) ||
            message.senderBotId ||
            senderName,
          ...(botUploadedUrl ? { url: botUploadedUrl } : {})
        }
      : {
          kind: 'person',
          id: message.senderId,
          ...(personFace.kind === 'generated' ? { seed: personFace.seed } : { url: personFace.src })
        }
    const ownerBadge = isBot ? formatBotOwnerBadge({ isOwnOwner: isOwnBot, ownerName, t }) : null
    const lastPart = (slot.parts?.length ?? 1) - 1
    const renderRow = (part: MessageView, index: number): React.JSX.Element => (
      <ContactChatMessageRow
        key={part.clientId}
        message={part}
        latest={part.clientId === latestMessageKey}
        isOwn={slot.isOwn}
        isGroup
        showHeader={slot.showHeader && index === 0}
        continuesGroup={index < lastPart || slot.continuesGroup}
        person={{ name: senderName, face: personFace }}
        senderBadge={
          ownerBadge && message.state === 'local'
            ? `${ownerBadge} · ${t('people.chat.stateLocal', 'Local only')}`
            : ownerBadge
        }
        customAvatar={
          isBot ? (
            localBot ? (
              <BotAvatar bot={localBot} className="size-6 rounded-[17%] text-2xs" />
            ) : (
              <BotAvatarTile
                src={botMember ? groupBotAvatarSrc(botMember) : null}
                fallbackSrc={botMember ? groupBotFaceSrc(botMember) : null}
                fallback={botInitial(senderName)}
                className="size-6 rounded-[17%] text-2xs"
              />
            )
          ) : undefined
        }
        senderAvatarDescriptor={senderAvatarDescriptor}
        forwardAvatarDirectory={forwardAvatarDirectory}
        mentionHints={mentionHints}
        highlighted={highlightedMessageId === part.clientId}
        anchoredDiscussion={anchoredDiscussionsByMessageId?.get(part.clientId) ?? null}
        selectionMode={selectionMode}
        selected={Boolean(selectedIds?.has(part.clientId))}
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
        person={{ name: senderName, face: personFace }}
        mentionHints={mentionHints}
        latestMessageKey={latestMessageKey}
        highlightedMessageId={highlightedMessageId}
        selectionMode={selectionMode}
        keepOpen={slot.parts.some((part) => anchoredDiscussionsByMessageId?.has(part.clientId))}
        renderRow={renderRow}
      />
    ) : (
      renderRow(message, 0)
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
