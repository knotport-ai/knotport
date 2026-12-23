import { Fragment, useImperativeHandle, useMemo, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useScrollFollow } from '@/lib/list-interaction/use-scroll-follow'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { parsePrivateVoiceMessageBody } from '../../../../../shared/conversations/chat-attachments'
import type { ForwardedAvatarDirectory } from '../../forward-message/ForwardedMessageCard'
import { parseForwardedMessage } from '../../forward-message/forwarded-message-model'
import {
  partitionAnchoredAgentRuns,
  resolveAnchoredAdjacentBotReply,
  sortTranscriptMessagesChronologically
} from '../ChatBotWorkingRow'
import { useTrackedAnchoredRunKeys } from '../ChatBotWorkingRunList'
import { MessageSelectCheckbox } from '../../conversations/message-actions/ConversationSelectionBar'
import {
  MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS,
  MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
  MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
} from '../../conversations/message-actions/message-highlight-style'
import {
  MessageDiscussionLink,
  type AnchoredDiscussionInfo
} from '../../conversations/message-actions/MessageDiscussionLink'
import type { MentionLabelHint } from '../message-mention-segments'
import type { ContactView } from '../people-view-model'
import { PersonAvatar } from '../PersonAvatar'
import { CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS } from '../chat-bubble-shape'
import { samePrivateAuthor, usePrivateMessageMotion } from './use-private-message-motion'
import { PrivateBotMessageRow } from './PrivateBotMessageRow'
import {
  PrivateFileAttachmentCard,
  type PrivateFileAttachmentCardProps
} from './PrivateFileAttachmentCard'
import { PrivateHumanMessageBubble } from './PrivateHumanMessageBubble'
import {
  PrivateActiveBotRuns,
  PrivateModeEmptyState,
  PrivateOutgoingDeliveryMeta,
  resolvePrivateMessageQuote
} from './PrivateModeTimelineParts'
import type {
  PrivateBotRunStatus,
  PrivateChatMessage,
  PrivateFileAttachmentItem
} from './private-mode-types'

const EMPTY_BOTS: readonly Bot[] = []
const EMPTY_MENTION_HINTS: readonly MentionLabelHint[] = []
const EMPTY_BOT_RUNS: readonly PrivateBotRunStatus[] = []

function resolvePrivateBotReplyBotId(msg: PrivateChatMessage): string | null {
  return msg.senderKind === 'bot' || Boolean(msg.botMeta) ? (msg.botMeta?.botId ?? null) : null
}

export function PrivateModeTimeline({
  peerName,
  peerFace,
  localEndpointId = '',
  ownBots = EMPTY_BOTS,
  mentionHints = EMPTY_MENTION_HINTS,
  messages,
  activeBotRuns = EMPTY_BOT_RUNS,
  resetKey,
  followLatestRef,
  files,
  onSaveReceivedFile,
  topContext = null,
  highlightedMessageId = null,
  anchoredDiscussionsByMessageId,
  selectionMode = false,
  selectedIds,
  onToggleSelect,
  onJumpToMessage,
  onOpenDiscussionThread
}: {
  peerName: string
  peerFace?: ContactView['face']
  localEndpointId?: string
  ownBots?: readonly Bot[]
  mentionHints?: readonly MentionLabelHint[]
  messages: readonly PrivateChatMessage[]
  activeBotRuns?: readonly PrivateBotRunStatus[]
  resetKey?: string
  followLatestRef?: React.Ref<() => void>
  files: PrivateFileAttachmentItem[]
  onSaveReceivedFile?: PrivateFileAttachmentCardProps['onSaveReceivedFile']
  topContext?: React.ReactNode
  highlightedMessageId?: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  selectionMode?: boolean
  selectedIds?: ReadonlySet<string>
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const scrollRef = useRef<HTMLDivElement>(null)
  const orderedMessages = useMemo(() => sortTranscriptMessagesChronologically(messages), [messages])
  const forwardAvatarDirectory = useMemo<ForwardedAvatarDirectory>(
    () => ({
      localBots: ownBots,
      people: peerFace ? [{ id: peerName, name: peerName, face: peerFace }] : undefined
    }),
    [ownBots, peerFace, peerName]
  )
  const messageById = useMemo(
    () => new Map(orderedMessages.map((e) => [e.messageId, e])),
    [orderedMessages]
  )
  const youLabel = t('bots.groups.you', 'You')
  const resolvedResetKey = resetKey ?? peerName
  const normalizedRuns = useMemo(
    () =>
      activeBotRuns.map((run) => ({
        ...run,
        state: (run.state === 'queued' ? 'queued' : 'working') as 'queued' | 'working'
      })),
    [activeBotRuns]
  )
  const { byTriggerMessageKey, bottomRuns, workingOrderByRunId } = useMemo(
    () =>
      partitionAnchoredAgentRuns(
        orderedMessages.map((msg) => ({ serverId: msg.messageId, clientId: msg.messageId })),
        normalizedRuns
      ),
    [orderedMessages, normalizedRuns]
  )
  const allActiveRunIds = useMemo(
    () => new Set(normalizedRuns.map((run) => run.runId)),
    [normalizedRuns]
  )
  const trackedAnchorKeys = useTrackedAnchoredRunKeys(resolvedResetKey, byTriggerMessageKey)
  const lastMsg = orderedMessages.at(-1) ?? null
  const latestMessageBotId = lastMsg ? resolvePrivateBotReplyBotId(lastMsg) : null
  const followingRef = useRef(true)
  const follow = useScrollFollow({ scrollRef, followingRef, threadKey: resolvedResetKey })
  const motion = { scrollRef, followingRef, threadKey: resolvedResetKey }
  const exitMotion = usePrivateMessageMotion({ ...motion, messages: orderedMessages })
  useImperativeHandle(followLatestRef, () => follow.resume, [follow.resume])

  return (
    <div
      ref={scrollRef}
      data-private-mode-timeline=""
      tabIndex={0}
      className="scrollbar-sleek relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
    >
      <div
        className={cn(
          'px-4 pt-11 pb-2 sm:px-5',
          orderedMessages.length > 0 && 'flex min-h-full flex-col justify-end'
        )}
      >
        <div
          data-private-transcript-column=""
          className="mx-auto w-full max-w-(--chat-content-max-width)"
        >
          {exitMotion}
          {topContext}
          {orderedMessages.length === 0 && files.length === 0 && activeBotRuns.length === 0 ? (
            <PrivateModeEmptyState peerName={peerName} />
          ) : null}

          {orderedMessages.map((msg, index) => {
            const isBot = msg.senderKind === 'bot' || Boolean(msg.botMeta)
            const isOutgoingHuman = !isBot && msg.direction === 'outgoing'
            const prev = index > 0 ? orderedMessages[index - 1] : null
            const prevIsBot = prev ? prev.senderKind === 'bot' || Boolean(prev.botMeta) : false
            const next = orderedMessages[index + 1]
            const continuesGroup = next !== undefined && samePrivateAuthor(msg, next)
            const quote = resolvePrivateMessageQuote(
              messageById,
              msg.replyToMessageId,
              peerName,
              youLabel
            )
            const isHighlighted = highlightedMessageId === msg.messageId
            const anchoredDiscussion = anchoredDiscussionsByMessageId?.get(msg.messageId) ?? null
            const isSelected = Boolean(selectedIds?.has(msg.messageId))
            const selectClick = selectionMode
              ? (event: React.MouseEvent) => {
                  event.preventDefault()
                  onToggleSelect?.(msg.messageId, event.shiftKey)
                }
              : undefined

            const hasTrackedAnchor = trackedAnchorKeys.has(msg.messageId)
            const anchoredRuns = byTriggerMessageKey.get(msg.messageId) ?? EMPTY_BOT_RUNS
            const adjacentReply = hasTrackedAnchor
              ? resolveAnchoredAdjacentBotReply(orderedMessages, index, {
                  isSystemOrEvent: () => false,
                  getMessageKey: (m) => m.messageId,
                  getBotReplyBotId: resolvePrivateBotReplyBotId
                })
              : null
            const anchoredSlot = hasTrackedAnchor ? (
              <PrivateActiveBotRuns
                activeBotRuns={anchoredRuns}
                resetKey={resolvedResetKey}
                latestMessageKey={adjacentReply?.replyKey ?? null}
                latestMessageBotId={adjacentReply?.replyBotId ?? null}
                allActiveRunIds={allActiveRunIds}
                queueOrderByRunId={workingOrderByRunId}
                listDataAttribute="data-anchored-agent-runs"
                listDataAttributeValue={msg.messageId}
                localEndpointId={localEndpointId}
                peerName={peerName}
                ownBots={ownBots}
              />
            ) : null

            if (isBot) {
              const botId = msg.botMeta?.botId ?? 'bot'
              const showHeader = !(prevIsBot && prev?.botMeta?.botId === botId)
              return (
                <Fragment key={msg.messageId}>
                  <PrivateBotMessageRow
                    msg={msg}
                    peerName={peerName}
                    localEndpointId={localEndpointId}
                    ownBots={ownBots}
                    showHeader={showHeader}
                    continuesGroup={continuesGroup}
                    quote={quote}
                    isHighlighted={isHighlighted}
                    anchoredDiscussion={anchoredDiscussion}
                    selectionMode={selectionMode}
                    isSelected={isSelected}
                    onSelectClick={selectClick}
                    onJumpToMessage={onJumpToMessage}
                    onOpenDiscussionThread={onOpenDiscussionThread}
                  />
                  {anchoredSlot}
                </Fragment>
              )
            }

            const voiceAttachment = parsePrivateVoiceMessageBody(msg.body)
            const forwarded = voiceAttachment ? null : parseForwardedMessage(msg.body)

            if (isOutgoingHuman) {
              const isQueued =
                msg.deliveryState === 'queued_offline' || msg.transport === 'offline_queued'
              const samePrevOutgoing = prev !== null && !prevIsBot && prev.direction === 'outgoing'
              return (
                <Fragment key={msg.messageId}>
                  <div
                    data-private-message={msg.messageId}
                    data-native-chat-message-id={msg.messageId}
                    data-native-chat-message-author="user"
                    data-native-chat-sender-kind="person"
                    data-native-chat-sender-id={msg.senderEndpointId}
                    data-native-chat-reply-unavailable=""
                    data-message-highlighted={isHighlighted ? 'true' : undefined}
                    data-message-selected={selectionMode && isSelected ? 'true' : undefined}
                    onClick={selectClick}
                    className={cn(
                      'group/msg flex items-start',
                      MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
                      selectionMode
                        ? 'cursor-pointer justify-between gap-2.5 select-none'
                        : 'flex-col items-end',
                      samePrevOutgoing ? CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS : 'mt-3 first:mt-0',
                      isHighlighted
                        ? MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS
                        : MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
                    )}
                  >
                    {selectionMode ? <MessageSelectCheckbox selected={isSelected} /> : null}
                    <div
                      className={cn(
                        'relative flex min-w-0 flex-col items-end',
                        selectionMode ? 'flex-1' : 'w-full'
                      )}
                    >
                      <div
                        data-message-bubble-wrapper=""
                        className={cn(
                          'flex min-w-0 flex-col items-end',
                          forwarded ? 'max-w-full sm:max-w-[90%]' : 'max-w-[88%]'
                        )}
                      >
                        <PrivateHumanMessageBubble
                          msg={msg}
                          isOwn
                          startsGroup={!samePrevOutgoing}
                          continuesGroup={continuesGroup}
                          voiceAttachment={voiceAttachment}
                          forwarded={forwarded}
                          quote={quote}
                          forwardAvatarDirectory={forwardAvatarDirectory}
                          mentionHints={mentionHints}
                          onJumpToMessage={onJumpToMessage}
                        />
                      </div>
                      {!selectionMode && anchoredDiscussion && onOpenDiscussionThread ? (
                        <MessageDiscussionLink
                          discussion={anchoredDiscussion}
                          align="right"
                          onOpenDiscussion={onOpenDiscussionThread}
                        />
                      ) : null}
                      <PrivateOutgoingDeliveryMeta
                        message={msg}
                        isQueued={isQueued}
                        selectionMode={selectionMode}
                      />
                    </div>
                  </div>
                  {anchoredSlot}
                </Fragment>
              )
            }

            const samePrevPeer = prev !== null && !prevIsBot && prev.direction === 'incoming'
            const showPeerAvatar = !samePrevPeer

            return (
              <Fragment key={msg.messageId}>
                <div
                  data-private-message={msg.messageId}
                  data-native-chat-message-id={msg.messageId}
                  data-native-chat-message-author="peer"
                  data-native-chat-sender-name={peerName}
                  data-native-chat-sender-kind="person"
                  data-native-chat-sender-id={msg.senderEndpointId}
                  data-native-chat-reply-unavailable=""
                  data-message-highlighted={isHighlighted ? 'true' : undefined}
                  data-message-selected={selectionMode && isSelected ? 'true' : undefined}
                  onClick={selectClick}
                  className={cn(
                    'group/msg flex items-start gap-2.5',
                    MESSAGE_ROW_HIGHLIGHT_BASE_CLASS,
                    samePrevPeer ? CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS : 'mt-3 first:mt-0',
                    selectionMode && 'cursor-pointer select-none',
                    isHighlighted
                      ? MESSAGE_ROW_HIGHLIGHT_ACTIVE_CLASS
                      : MESSAGE_ROW_HIGHLIGHT_IDLE_CLASS
                  )}
                >
                  {selectionMode ? <MessageSelectCheckbox selected={isSelected} /> : null}
                  {peerFace ? (
                    <div data-message-sender-avatar="" className="w-6 shrink-0 pt-0.5">
                      {showPeerAvatar ? (
                        <PersonAvatar face={peerFace} name={peerName} className="size-6 text-2xs" />
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex min-w-0 flex-1 flex-col items-start">
                    <div
                      data-message-bubble-wrapper=""
                      className={cn('min-w-0', forwarded ? 'max-w-full' : 'max-w-[88%]')}
                    >
                      <PrivateHumanMessageBubble
                        msg={msg}
                        isOwn={false}
                        startsGroup={!samePrevPeer}
                        continuesGroup={continuesGroup}
                        voiceAttachment={voiceAttachment}
                        forwarded={forwarded}
                        quote={quote}
                        forwardAvatarDirectory={forwardAvatarDirectory}
                        mentionHints={mentionHints}
                        onJumpToMessage={onJumpToMessage}
                      />
                    </div>
                    {!selectionMode && anchoredDiscussion && onOpenDiscussionThread ? (
                      <MessageDiscussionLink
                        discussion={anchoredDiscussion}
                        align="left"
                        onOpenDiscussion={onOpenDiscussionThread}
                      />
                    ) : null}
                  </div>
                </div>
                {anchoredSlot}
              </Fragment>
            )
          })}

          <PrivateActiveBotRuns
            activeBotRuns={bottomRuns}
            resetKey={resolvedResetKey}
            latestMessageKey={lastMsg?.messageId ?? null}
            latestMessageBotId={latestMessageBotId}
            allActiveRunIds={allActiveRunIds}
            queueOrderByRunId={workingOrderByRunId}
            localEndpointId={localEndpointId}
            peerName={peerName}
            ownBots={ownBots}
          />

          {files.map((item) => (
            <div
              key={`${item.status === 'received' ? 'incoming' : 'outgoing'}:${item.transferId}`}
              className={cn(
                'mt-3 max-w-[420px] first:mt-0',
                item.status !== 'received' && 'ml-auto'
              )}
            >
              <PrivateFileAttachmentCard item={item} onSaveReceivedFile={onSaveReceivedFile} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
