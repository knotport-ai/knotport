import { Fragment, useMemo, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botFaceSeed } from '../../../../shared/bot-avatar'
import { applyEffectiveAgentRunStates } from '../../../../shared/conversations/agent-run-state'
import {
  isBotInviteRequestMessage,
  type ClientMessageId,
  type EndedAgentRunView,
  type GroupConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import type { ForwardedAvatarDescriptor } from '../forward-message/forwarded-message-model'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import { chatCalendarDayKey, ChatDateDivider } from '../people/chat-date-divider'
import {
  partitionAnchoredAgentRuns,
  resolveAnchoredAdjacentBotReply,
  sortTranscriptMessagesChronologically
} from '../people/ChatBotWorkingRow'
import { useTrackedAnchoredRunKeys } from '../people/ChatBotWorkingRunList'
import { ContactChatMessageRow, formatBotOwnerBadge } from '../people/ContactChatMessageRow'
import { useStableRowHandlers } from '../people/use-stable-row-handlers'
import type { MentionLabelHint } from '../people/message-mention-segments'
import {
  useChatTranscriptAutoScroll,
  useChatTranscriptJumpToLatest,
  useChatTranscriptResize
} from '../people/use-chat-transcript-scroll'
import { useReconciledAgentRuns } from '../people/use-reconciled-agent-runs'
import { NativeChatJumpToLatest } from '../native-chat/viewport/scroll/NativeChatJumpToLatest'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import { BotAvatar, BotAvatarTile } from './BotAvatar'
import {
  groupBotAvatarSrc,
  groupBotFaceSrc,
  isDisplayableAvatarImageUrl,
  personFaceOf
} from './BotGroupMosaic'
import { extractUnifiedGroupRailItems } from './rail/group-message-rail-items'
import { GroupMessageRail } from './rail/GroupMessageRail'
import { useGroupMessageRail } from './rail/use-group-message-rail'
import {
  UnifiedGroupActiveRuns,
  UnifiedGroupEventLine,
  type UnifiedGroupAgentRunView
} from './UnifiedGroupChatParts'

const GROUP_WINDOW_MS = 3 * 60_000
const NO_ENDED_RUNS: readonly EndedAgentRunView[] = []
const EMPTY_GROUP_RUNS: readonly UnifiedGroupAgentRunView[] = []

function isGroupSystemOrEventMessage(message: MessageView): boolean {
  return (
    message.kind === 'event' ||
    message.senderKind === 'system' ||
    typeof message.metadata?.event === 'string'
  )
}

function resolveGroupBotReplyBotId(message: MessageView): string | null {
  return message.senderKind === 'bot' && !isGroupSystemOrEventMessage(message)
    ? (message.senderBotId ?? null)
    : null
}

export function UnifiedGroupTranscript({
  group,
  accountId,
  messages,
  localBots,
  activeRuns,
  endedRuns = NO_ENDED_RUNS,
  reconcileKey,
  delegations,
  nowMs,
  highlightedMessageId = null,
  anchoredDiscussionsByMessageId,
  topContext = null,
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
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  localBots: readonly Bot[]
  activeRuns: readonly UnifiedGroupAgentRunView[]
  endedRuns?: readonly EndedAgentRunView[]
  reconcileKey?: string
  delegations: readonly DelegationView[]
  nowMs?: number
  highlightedMessageId?: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  topContext?: React.ReactNode
  selectionMode?: boolean
  selectedIds?: ReadonlySet<string>
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onRetry: (clientId: ClientMessageId) => void
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply: (message: MessageView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const rowHandlers = useStableRowHandlers({
    onToggleSelect,
    onJumpToMessage,
    onOpenDiscussionThread,
    onRetry,
    onEdit,
    onDiscard,
    onReply
  })
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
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
  const forwardAvatarDirectory = useMemo<ForwardedAvatarDirectory>(
    () => ({
      localBots,
      groupBots: group.botMembers,
      people: group.members.map((member) => ({
        id: member.accountId,
        name: member.displayName || member.accountId,
        face: personFaceOf(member.accountId, member.avatarUrl)
      }))
    }),
    [group.botMembers, group.members, localBots]
  )
  const railItems = useMemo(
    () =>
      extractUnifiedGroupRailItems({
        group,
        accountId,
        messages: visibleMessages,
        delegations,
        localBots
      }),
    [group, accountId, visibleMessages, delegations, localBots]
  )
  const rail = useGroupMessageRail({
    scrollRef,
    items: railItems,
    onBeforeScroll: () => {
      stickToBottomRef.current = false
    }
  })

  useChatTranscriptResize(scrollRef, stickToBottomRef)
  const jump = useChatTranscriptJumpToLatest(scrollRef, stickToBottomRef)
  useChatTranscriptAutoScroll({
    scrollRef,
    stickToBottomRef,
    messages: visibleMessages,
    activeRuns: reconciledRuns,
    scrollOnInitial: true
  })
  const mentionHints = useMemo<MentionLabelHint[]>(() => {
    const hints: MentionLabelHint[] = []
    for (const bot of group.botMembers) {
      if (bot.displayName) {
        hints.push({ kind: 'bot', label: bot.displayName })
      }
    }
    for (const bot of localBots) {
      if (bot.name) {
        hints.push({ kind: 'bot', label: bot.name })
      }
    }
    for (const member of group.members) {
      if (member.displayName) {
        hints.push({ kind: 'person', label: member.displayName })
      }
    }
    return hints
  }, [group.botMembers, group.members, localBots])

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        data-group-chat-scroll=""
        onScroll={(event) => jump.onScroll(event.currentTarget)}
        className="scrollbar-sleek h-full overflow-x-hidden overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
      >
        <div className={cn('pt-10 pb-7', rail.visible ? 'px-11' : 'px-4 sm:px-5')}>
          <div
            data-group-transcript-column=""
            className="mx-auto w-full max-w-(--chat-content-max-width)"
          >
            {topContext}
            {visibleMessages.map((message, index) => {
              const prev = index > 0 ? visibleMessages[index - 1] : null
              const prevDay = prev ? chatCalendarDayKey(prev.createdAt) : ''
              const currDay = chatCalendarDayKey(message.createdAt)
              const showDateDivider = currDay !== '' && currDay !== prevDay

              if (message.kind === 'event' || message.senderKind === 'system') {
                return (
                  <Fragment key={message.clientId}>
                    {showDateDivider ? (
                      <ChatDateDivider iso={message.createdAt} nowMs={nowMs} />
                    ) : null}
                    <UnifiedGroupEventLine message={message} group={group} />
                  </Fragment>
                )
              }

              const isBot = message.senderKind === 'bot'
              const isOwn = !isBot && message.senderId === accountId
              const prevWasSameAuthor =
                prev &&
                prev.kind !== 'event' &&
                prev.senderKind === message.senderKind &&
                (isBot
                  ? prev.senderBotId === message.senderBotId
                  : prev.senderId === message.senderId)
              const prevMs = prev ? Date.parse(prev.createdAt) : Number.NaN
              const currMs = Date.parse(message.createdAt)
              const closeInTime =
                Number.isFinite(prevMs) &&
                Number.isFinite(currMs) &&
                currMs - prevMs < GROUP_WINDOW_MS
              const showHeader = showDateDivider || !prevWasSameAuthor || !closeInTime

              const botMember = isBot
                ? group.botMembers.find((b) => b.botId === message.senderBotId)
                : undefined
              const localBot = isBot
                ? localBots.find((b) => b.id === message.senderBotId)
                : undefined
              const personMember = group.members.find((m) => m.accountId === message.senderId)
              const isOwnBot =
                isBot &&
                (botMember?.ownerAccountId === accountId || (!botMember && Boolean(localBot)))
              const ownerName = botMember
                ? group.members.find((m) => m.accountId === botMember.ownerAccountId)?.displayName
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
                    ...(personFace.kind === 'generated'
                      ? { seed: personFace.seed }
                      : { url: personFace.src })
                  }

              const hasTrackedAnchor = trackedAnchorKeys.has(message.clientId)
              const anchoredRuns = byTriggerMessageKey.get(message.clientId) ?? EMPTY_GROUP_RUNS
              const adjacentReply = hasTrackedAnchor
                ? resolveAnchoredAdjacentBotReply(visibleMessages, index, {
                    isSystemOrEvent: isGroupSystemOrEventMessage,
                    getMessageKey: (m) => m.clientId,
                    getBotReplyBotId: resolveGroupBotReplyBotId
                  })
                : null

              return (
                <Fragment key={message.clientId}>
                  {showDateDivider ? (
                    <ChatDateDivider iso={message.createdAt} nowMs={nowMs} />
                  ) : null}
                  <ContactChatMessageRow
                    message={message}
                    isOwn={isOwn}
                    isGroup
                    showHeader={showHeader}
                    person={{
                      name: senderName,
                      face: personFace
                    }}
                    senderBadge={
                      isBot ? formatBotOwnerBadge({ isOwnOwner: isOwnBot, ownerName, t }) : null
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
                    highlighted={highlightedMessageId === message.clientId}
                    anchoredDiscussion={
                      anchoredDiscussionsByMessageId?.get(message.clientId) ?? null
                    }
                    selectionMode={selectionMode}
                    selected={Boolean(selectedIds?.has(message.clientId))}
                    onToggleSelect={rowHandlers.onToggleSelect}
                    onJumpToMessage={rowHandlers.onJumpToMessage}
                    onOpenDiscussionThread={rowHandlers.onOpenDiscussionThread}
                    onRetry={rowHandlers.onRetry}
                    onEdit={rowHandlers.onEdit}
                    onDiscard={rowHandlers.onDiscard}
                    onReply={rowHandlers.onReply}
                  />
                  {hasTrackedAnchor ? (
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
                      listDataAttributeValue={message.serverId ?? message.clientId}
                      offlineAlign={isOwn ? 'right' : 'bubble'}
                    />
                  ) : null}
                </Fragment>
              )
            })}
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
          </div>
        </div>
      </div>
      <GroupMessageRail rail={rail} scrollRef={scrollRef} onSelect={rail.jumpToItem} />
      <NativeChatJumpToLatest visible={jump.showJump} onJump={jump.jumpToLatest} />
    </div>
  )
}
