// Live Bot progress rows, bot reply presentation helpers, and transcript rendering for 1:1 DMs.
import { Fragment, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { applyEffectiveAgentRunStates } from '../../../../shared/conversations/agent-run-state'
import {
  isBotInviteRequestMessage,
  type ActiveAgentRunView,
  type ClientMessageId,
  type DirectConversationView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { filterAgentRunsForThread } from '../conversations/message-actions/message-quote-model'
import { useChatAgentRuns, useChatEndedAgentRuns } from './use-chat-agent-runs'
import { useReconciledAgentRuns } from './use-reconciled-agent-runs'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import { chatCalendarDayKey, ChatDateDivider } from './chat-date-divider'
import {
  ChatBotWorkingRow,
  partitionAnchoredAgentRuns,
  resolveAnchoredAdjacentBotReply,
  sortTranscriptMessagesChronologically
} from './ChatBotWorkingRow'
import {
  ChatBotWorkingRunList,
  useTrackedAnchoredRunKeys,
  type WorkingRunListSlotProps
} from './ChatBotWorkingRunList'
import { ContactChatDelegationRow } from './ContactChatDelegationRow'
import { ContactChatMessageRow } from './ContactChatMessageRow'
import { useStableRowHandlers } from './use-stable-row-handlers'
import {
  isDirectSystemNotice,
  renderDirectBotAvatar,
  renderDirectSystemNotice,
  resolveDirectBotBadge,
  resolveDirectBotMessageMeta,
  resolveRemoteBotAvatarSrc
} from './ContactChatSystemNotice'
import type { MentionLabelHint } from './message-mention-segments'
import type { ContactView } from './people-view-model'

export { isDirectSystemNotice, resolveDirectBotMessageMeta }

export function useDirectChatReconciledAgentRuns(args: {
  chatKey: string
  conversation: DirectConversationView | null
  activeThreadId: string | null
  allMessages: readonly MessageView[]
  visibleMessages: readonly MessageView[]
}): readonly ActiveAgentRunView[] {
  const rawActiveRuns = useChatAgentRuns(args.conversation?.id)
  const endedRuns = useChatEndedAgentRuns(args.conversation?.id)
  const threadScopedRawRuns = useMemo(
    () =>
      applyEffectiveAgentRunStates(
        filterAgentRunsForThread(rawActiveRuns, args.activeThreadId, args.allMessages),
        args.conversation?.botMembers
      ),
    [args.activeThreadId, args.allMessages, args.conversation?.botMembers, rawActiveRuns]
  )
  const threadScopedEndedRuns = useMemo(
    () => filterAgentRunsForThread(endedRuns, args.activeThreadId, args.allMessages),
    [args.activeThreadId, args.allMessages, endedRuns]
  )
  return useReconciledAgentRuns(
    args.activeThreadId
      ? `${args.conversation?.id ?? args.chatKey}:thread:${args.activeThreadId}`
      : (args.conversation?.id ?? args.chatKey),
    threadScopedRawRuns,
    args.visibleMessages,
    threadScopedEndedRuns
  )
}

const GROUP_WINDOW_MS = 3 * 60_000
const EMPTY_ACTIVE_RUNS: readonly ActiveAgentRunView[] = []

function resolveDirectBotReplyBotId(message: MessageView): string | null {
  return message.senderKind === 'bot' &&
    !isDirectSystemNotice(message) &&
    message.kind !== 'delegation'
    ? (message.senderBotId ?? null)
    : null
}

function ContactChatActiveRunRow({
  run,
  botMember,
  localBot,
  accountId,
  person,
  queueOrder,
  offlineAlign = 'default'
}: {
  run: ActiveAgentRunView
  botMember: NonNullable<DirectConversationView['botMembers']>[number] | undefined
  localBot: Bot | undefined
  accountId: AccountId
  person: ContactView
  queueOrder?: number
  offlineAlign?: 'default' | 'bubble' | 'right'
}): React.JSX.Element {
  const t = useTranslate()
  const botName = botMember?.displayName ?? localBot?.name ?? run.botId
  const isOwnOwner = run.ownerAccountId === accountId || (!botMember && Boolean(localBot))
  const ownerName = isOwnOwner
    ? t('people.chat.you', 'You')
    : run.ownerAccountId === person.id
      ? person.name
      : run.ownerAccountId
  const senderBadge = resolveDirectBotBadge(
    run.ownerAccountId,
    Boolean(localBot),
    accountId,
    person,
    t
  )
  const avatar = renderDirectBotAvatar(
    localBot,
    resolveRemoteBotAvatarSrc(botMember, localBot, run.botId),
    botName
  )
  return (
    <ChatBotWorkingRow
      botId={run.botId}
      botName={botName}
      ownerName={ownerName}
      isOwnOwner={isOwnOwner}
      senderBadge={senderBadge}
      queueOrder={queueOrder}
      avatar={avatar}
      state={run.state}
      startedAt={run.startedAt}
      stepLabel={run.stepLabel}
      offlineAlign={offlineAlign}
    />
  )
}

export function ContactChatActiveRuns({
  activeRuns,
  resetKey,
  offlineAlign = 'default',
  conversation,
  ownBots,
  accountId,
  person,
  ...slotProps
}: WorkingRunListSlotProps & {
  activeRuns: readonly ActiveAgentRunView[]
  resetKey?: string
  offlineAlign?: 'default' | 'bubble' | 'right'
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
}): React.JSX.Element | null {
  return (
    <ChatBotWorkingRunList
      {...slotProps}
      runs={activeRuns}
      resetKey={resetKey ?? conversation?.id ?? person.id}
      listDataAttribute={slotProps.listDataAttribute ?? 'data-contact-chat-active-runs'}
      renderRun={(run, { queueOrder }) => (
        <ContactChatActiveRunRow
          run={run}
          botMember={conversation?.botMembers?.find((b) => b.botId === run.botId)}
          localBot={ownBots.find((b) => b.id === run.botId)}
          accountId={accountId}
          person={person}
          queueOrder={queueOrder}
          offlineAlign={offlineAlign}
        />
      )}
    />
  )
}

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
  const forwardAvatarDirectory = useMemo<ForwardedAvatarDirectory>(
    () => ({
      localBots: ownBots,
      groupBots: conversation?.botMembers,
      people: [{ id: person.id, name: person.name, face: person.face }]
    }),
    [conversation?.botMembers, ownBots, person.face, person.id, person.name]
  )
  return (
    <>
      {visibleMessages.map((message, index) => {
        const prev = index > 0 ? visibleMessages[index - 1] : null
        const prevDay = prev ? chatCalendarDayKey(prev.createdAt) : ''
        const currDay = chatCalendarDayKey(message.createdAt)
        const showDateDivider = currDay !== '' && currDay !== prevDay

        if (isDirectSystemNotice(message)) {
          return (
            <Fragment key={message.clientId}>
              {showDateDivider ? <ChatDateDivider iso={message.createdAt} /> : null}
              <div
                data-contact-system-notice={message.clientId}
                className="my-3 flex items-center justify-center px-4 text-center text-2xs text-muted-foreground"
              >
                {renderDirectSystemNotice({
                  message,
                  conversation,
                  ownBots,
                  accountId,
                  person,
                  t
                })}
              </div>
            </Fragment>
          )
        }

        const isBot = message.senderKind === 'bot'
        const isOwn = !isBot && message.senderId === accountId
        const sameSender =
          prev !== null &&
          !isDirectSystemNotice(prev) &&
          prev.senderKind === message.senderKind &&
          (isBot ? prev.senderBotId === message.senderBotId : prev.senderId === message.senderId)
        const prevMs = prev ? Date.parse(prev.createdAt) : Number.NaN
        const currMs = Date.parse(message.createdAt)
        const closeInTime =
          Number.isFinite(prevMs) && Number.isFinite(currMs) && currMs - prevMs < GROUP_WINDOW_MS
        const showHeader = showDateDivider || !sameSender || !closeInTime
        const botMeta = isBot
          ? resolveDirectBotMessageMeta({ message, conversation, ownBots, accountId, person, t })
          : null

        const hasTrackedAnchor = trackedAnchorKeys.has(message.clientId)
        const anchoredRuns = byTriggerMessageKey.get(message.clientId) ?? EMPTY_ACTIVE_RUNS
        const adjacentReply = hasTrackedAnchor
          ? resolveAnchoredAdjacentBotReply(visibleMessages, index, {
              isSystemOrEvent: isDirectSystemNotice,
              getMessageKey: (m) => m.clientId,
              getBotReplyBotId: resolveDirectBotReplyBotId
            })
          : null

        return (
          <Fragment key={message.clientId}>
            {showDateDivider ? <ChatDateDivider iso={message.createdAt} /> : null}
            {message.kind === 'delegation' ? (
              <ContactChatDelegationRow
                message={message}
                conversation={conversation}
                accountId={accountId}
                person={person}
                delegations={delegations}
              />
            ) : (
              <ContactChatMessageRow
                message={message}
                latest={message.clientId === latestMessageKey}
                isOwn={isOwn}
                showHeader={showHeader}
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
                onToggleSelect={rowHandlers.onToggleSelect}
                onJumpToMessage={rowHandlers.onJumpToMessage}
                onOpenDiscussionThread={rowHandlers.onOpenDiscussionThread}
                onRetry={rowHandlers.onRetry}
                onEdit={rowHandlers.onEdit}
                onDiscard={rowHandlers.onDiscard}
                onReply={rowHandlers.onReply}
              />
            )}
            {hasTrackedAnchor ? (
              <ContactChatActiveRuns
                activeRuns={anchoredRuns}
                resetKey={resolvedResetKey}
                latestMessageKey={adjacentReply?.replyKey ?? null}
                latestMessageBotId={adjacentReply?.replyBotId ?? null}
                allActiveRunIds={allActiveRunIds}
                queueOrderByRunId={workingOrderByRunId}
                listDataAttribute="data-anchored-agent-runs"
                listDataAttributeValue={message.serverId ?? message.clientId}
                offlineAlign={isOwn ? 'right' : 'bubble'}
                conversation={conversation}
                ownBots={ownBots}
                accountId={accountId}
                person={person}
              />
            ) : null}
          </Fragment>
        )
      })}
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
    </>
  )
}
