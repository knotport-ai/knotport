import { useLayoutEffect, useMemo, useRef } from 'react'
import { Check, Clock, Lock, Radio, ShieldCheck } from 'lucide-react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { botFaceSeed } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import { BotIdSchema, type MessageMentionView } from '../../../../../shared/conversations/chat-view'
import { parsePrivateVoiceMessageBody } from '../../../../../shared/conversations/chat-attachments'
import { formatVoiceDuration } from '../../voice/voice-transcription'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { botInitial } from '../../../../../shared/bots/bot-avatar-fallback'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { BotAvatar, BotAvatarTile } from '../../bots/BotAvatar'
import { botFaceSrc, useBotUploadSrc } from '../../bots/bot-avatar-image'
import {
  truncateQuoteSnippet,
  type MessageQuoteReference
} from '../../conversations/message-actions/message-quote-model'
import { ChatBotWorkingRow, sortActiveAgentRuns } from '../ChatBotWorkingRow'
import { ChatBotWorkingRunList, type WorkingRunListSlotProps } from '../ChatBotWorkingRunList'
import { formatBotOwnerBadge } from '../ContactChatMessageRow'
import { splitMessageBodyWithMentions, type MentionLabelHint } from '../message-mention-segments'
import type {
  PrivateBotAvatarDescriptor,
  PrivateBotRunStatus,
  PrivateChatMessage,
  PrivateMessageMention
} from './private-mode-types'

const NO_BOT_AVATAR = { id: '', hostId: LOCAL_EXECUTION_HOST_ID, avatar: null } as const

function toMessageMentionViews(
  mentions: readonly PrivateMessageMention[] | undefined
): MessageMentionView[] | undefined {
  if (!mentions?.length) {
    return undefined
  }
  const views: MessageMentionView[] = []
  for (const mention of mentions) {
    if (mention.kind === 'bot' && mention.botId) {
      const parsed = BotIdSchema.safeParse(mention.botId)
      if (parsed.success) {
        views.push({ kind: 'bot', botId: parsed.data, label: mention.label })
      }
    } else if (mention.kind === 'person' && mention.accountId) {
      const parsed = AccountIdSchema.safeParse(mention.accountId)
      if (parsed.success) {
        views.push({ kind: 'person', accountId: parsed.data, label: mention.label })
      }
    }
  }
  return views.length > 0 ? views : undefined
}

export function renderPrivateHighlightedBody(
  body: string,
  mentions: readonly PrivateMessageMention[] | undefined,
  mentionHints: readonly MentionLabelHint[]
): React.ReactNode {
  const segments = splitMessageBodyWithMentions(body, toMessageMentionViews(mentions), mentionHints)
  if (segments.length === 1 && segments[0]?.kind === 'text') {
    return body
  }
  return segments.map((segment, index) =>
    segment.kind === 'mention' ? (
      <span
        key={index}
        data-message-mention={segment.mentionKind}
        className="rounded-[5px] bg-callout-note/14 px-1 py-[0.5px] font-medium text-callout-note"
      >
        {segment.text}
      </span>
    ) : (
      <span key={index}>{segment.text}</span>
    )
  )
}

export function resolvePrivateMessageQuote(
  messageById: ReadonlyMap<string, PrivateChatMessage>,
  replyToMessageId: string | null,
  peerName: string,
  youLabel: string
): MessageQuoteReference | null {
  if (!replyToMessageId) {
    return null
  }
  const target = messageById.get(replyToMessageId)
  if (!target) {
    return null
  }
  const targetIsBot = target.senderKind === 'bot' || Boolean(target.botMeta)
  const authorName = targetIsBot
    ? (target.botMeta?.botName ?? 'Bot')
    : target.direction === 'outgoing'
      ? youLabel
      : peerName
  const targetVoice = parsePrivateVoiceMessageBody(target.body)
  return {
    messageId: target.messageId,
    authorName,
    snippet: targetVoice
      ? `Voice message (${formatVoiceDuration(targetVoice.durationMs)})`
      : truncateQuoteSnippet(target.body),
    senderKind: targetIsBot ? 'bot' : 'person'
  }
}

export function resolvePrivateBotAvatarSrc(
  avatar: PrivateBotAvatarDescriptor | undefined,
  localBot: Bot | undefined,
  botId: string
): string | null {
  if (
    avatar?.source === 'uploaded' &&
    avatar.uploadedAsset?.toLowerCase().startsWith('data:image/')
  ) {
    return avatar.uploadedAsset
  }
  if (avatar?.seed?.trim()) {
    return botFaceSrc(avatar.seed.trim())
  }
  if (localBot) {
    return botFaceSrc(botFaceSeed(localBot))
  }
  return botId.trim() ? botFaceSrc(botId.trim()) : null
}

export function PrivateActiveBotRunRow({
  run,
  localEndpointId,
  peerName,
  localBot,
  queueOrder
}: {
  run: PrivateBotRunStatus
  localEndpointId: string
  peerName: string
  localBot: Bot | undefined
  queueOrder?: number
}): React.JSX.Element {
  const t = useTranslate()
  const localUploadSrc = useBotUploadSrc(localBot ?? NO_BOT_AVATAR)
  const isOwnBot = run.ownerEndpointId === localEndpointId || Boolean(localBot)
  const ownerName = isOwnBot ? t('people.chat.you', 'You') : peerName
  const senderBadge = formatBotOwnerBadge({ isOwnOwner: isOwnBot, ownerName: peerName, t })
  const avatarSrc = localUploadSrc ?? resolvePrivateBotAvatarSrc(run.avatar, localBot, run.botId)
  const avatar = localBot ? (
    <BotAvatar bot={localBot} className="size-6 rounded-[17%] text-2xs" />
  ) : (
    <BotAvatarTile
      src={avatarSrc}
      fallback={botInitial(run.botName)}
      className="size-6 rounded-[17%] text-2xs"
    />
  )

  return (
    <div data-private-bot-run={run.runId}>
      <ChatBotWorkingRow
        botId={run.botId}
        botName={run.botName}
        ownerName={ownerName}
        isOwnOwner={isOwnBot}
        senderBadge={senderBadge}
        queueOrder={queueOrder}
        avatar={avatar}
        state={run.state === 'queued' ? 'queued' : 'working'}
        startedAt={run.startedAt}
        stepLabel={run.stepLabel}
      />
    </div>
  )
}

export function PrivateActiveBotRuns({
  activeBotRuns,
  resetKey,
  localEndpointId,
  peerName,
  ownBots,
  ...slotProps
}: WorkingRunListSlotProps & {
  activeBotRuns: readonly PrivateBotRunStatus[]
  resetKey: string
  localEndpointId: string
  peerName: string
  ownBots: readonly Bot[]
}): React.JSX.Element | null {
  const orderedRuns = useMemo(
    () =>
      sortActiveAgentRuns(activeBotRuns).map((run) => ({
        ...run,
        state: (run.state === 'queued' ? 'queued' : 'working') as 'queued' | 'working'
      })),
    [activeBotRuns]
  )
  return (
    <ChatBotWorkingRunList
      {...slotProps}
      runs={orderedRuns}
      resetKey={resetKey}
      spacing="compact"
      listDataAttribute={slotProps.listDataAttribute ?? 'data-private-active-bot-runs'}
      renderRun={(run, { queueOrder }) => (
        <PrivateActiveBotRunRow
          run={run}
          localEndpointId={localEndpointId}
          peerName={peerName}
          localBot={ownBots.find((b) => b.id === run.botId)}
          queueOrder={queueOrder}
        />
      )}
    />
  )
}

export function usePrivateTimelineAutoScroll({
  scrollRef,
  stickToBottomRef,
  messages,
  fileCount,
  activeBotRuns
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.RefObject<boolean>
  messages: readonly PrivateChatMessage[]
  fileCount: number
  activeBotRuns: readonly PrivateBotRunStatus[]
}): void {
  const lastTailKeyRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) {
      return
    }
    const tail = messages.at(-1)
    const runKey = activeBotRuns.map((r) => `${r.runId}:${r.state}:${r.stepLabel ?? ''}`).join(',')
    const tailKey = `${tail ? `${tail.messageId}:${messages.length}` : 'empty'}|${fileCount}|${runKey}`
    const prevKey = lastTailKeyRef.current
    lastTailKeyRef.current = tailKey
    if (tailKey === prevKey || !stickToBottomRef.current) {
      return
    }
    const isOwnHumanTail =
      prevKey !== null &&
      tail !== undefined &&
      tail.senderKind !== 'bot' &&
      !tail.botMeta &&
      tail.direction === 'outgoing' &&
      !prevKey.startsWith(`${tail.messageId}:`)
    if (isOwnHumanTail && typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: motionSafeScrollBehavior() })
    } else {
      scroller.scrollTop = scroller.scrollHeight
    }
  }, [activeBotRuns, fileCount, messages, scrollRef, stickToBottomRef])
}

export function DeliveryStateLabel({
  message
}: {
  message: PrivateChatMessage
}): React.JSX.Element {
  const t = useTranslate()
  if (message.deliveryState === 'queued_offline' || message.transport === 'offline_queued') {
    return (
      <>
        <Clock className="size-3 shrink-0 text-status-warning-text" aria-hidden />
        <span>
          {t(
            'people.privateMode.delivery.queuedLocally',
            'Queued locally · delivers when peer is online (zero server storage)'
          )}
        </span>
      </>
    )
  }
  const Icon =
    message.transport === 'stateless_relay'
      ? Radio
      : message.transport === 'direct_lan' || message.transport === 'direct_wan'
        ? ShieldCheck
        : Check
  const isDirect = message.transport === 'direct_lan' || message.transport === 'direct_wan'
  const label =
    message.transport === 'stateless_relay'
      ? t('people.privateMode.delivery.sentRelay', 'Sent via stateless relay')
      : t('people.privateMode.delivery.sentDirect', 'Sent direct')
  return (
    <>
      <Icon className={cn('size-3 shrink-0', isDirect && 'text-status-success')} aria-hidden />
      <span>{label}</span>
    </>
  )
}

export function PrivateOutgoingDeliveryMeta({
  message,
  isQueued,
  selectionMode
}: {
  message: PrivateChatMessage
  isQueued: boolean
  selectionMode: boolean
}): React.JSX.Element | null {
  if (isQueued) {
    return (
      <div
        data-private-delivery-state={message.deliveryState}
        className="mt-1 flex items-center gap-1 px-1 text-2xs text-muted-foreground"
      >
        <DeliveryStateLabel message={message} />
      </div>
    )
  }
  if (selectionMode) {
    return null
  }
  return (
    <div
      data-private-delivery-state={message.deliveryState}
      data-message-hover-actions=""
      className="pointer-events-none absolute top-full right-0 z-10 flex w-max max-w-full items-center pt-0.5 text-2xs text-chat-foreground-faint opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100"
    >
      <div className="flex items-center gap-1 rounded-md border border-border/60 bg-popover/95 px-1.5 py-0.5 shadow-xs">
        <DeliveryStateLabel message={message} />
      </div>
    </div>
  )
}

export function PrivateModeEmptyState({ peerName }: { peerName: string }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-private-mode-empty=""
      className="mx-auto max-w-md rounded-xl border border-dashed border-border bg-muted/20 px-5 py-6 text-center text-xs text-muted-foreground"
    >
      <Lock className="mx-auto mb-2 size-5 text-status-success" aria-hidden />
      <div className="font-semibold text-foreground">
        {t('people.privateMode.emptyTitle', 'Private channel with {{name}}', {
          name: peerName
        })}
      </div>
      <p className="mt-1 leading-relaxed">
        {t(
          'people.privateMode.emptyBody',
          'Messages stay on your devices only and never touch Knotport cloud servers. If {{name}} is offline, messages queue locally until they reconnect.',
          { name: peerName }
        )}
      </p>
    </div>
  )
}
