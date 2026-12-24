// Shared Bot working/offline transcript row for Group chat & 1:1 DM. Reuses the exact
// avatar/header geometry of `ContactChatMessageRow` so the Bot identity stays pixel-locked when
// the live working status swaps atomically to the final Bot reply bubble.
import { lazy, Suspense } from 'react'
import { ChevronDown, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { nativeChatLoaderState } from '../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { orderTranscriptMessages } from '../../../../shared/conversations/message-send-order'
import { setBotRunTraceOpen, useOpenBotRunTraces } from '../bots/shared-bot-session-inspector'
import { NativeChatExpandable } from '../native-chat/messages/disclosure/NativeChatExpandable'
import { NativeChatWorkingStatus } from '../native-chat/conversation/turns/NativeChatWorkingStatus'
import {
  CHAT_MESSAGE_AVATAR_SLOT_CLASS,
  CHAT_MESSAGE_BADGE_CLASS,
  CHAT_MESSAGE_COLUMN_CLASS,
  CHAT_MESSAGE_HEADER_CLASS,
  CHAT_MESSAGE_ROW_CLASS,
  CHAT_MESSAGE_SENDER_NAME_CLASS
} from './ContactChatMessageRow'

const BotRunTrace = lazy(() => import('../bots/BotRunTrace'))

/** Deterministically orders active runs by initial start time, optional trigger index, then runId. */
export function sortActiveAgentRuns<
  TRun extends {
    runId?: string
    startedAt?: number | null
    triggerMessageId?: string | null
  }
>(runs: readonly TRun[], triggerIndexByServerId?: ReadonlyMap<string, number>): TRun[] {
  return [...runs].sort((a, b) => {
    const aStart = a.startedAt ?? Number.MAX_SAFE_INTEGER
    const bStart = b.startedAt ?? Number.MAX_SAFE_INTEGER
    if (aStart !== bStart) {
      return aStart - bStart
    }
    if (triggerIndexByServerId) {
      const aTriggerIdx = a.triggerMessageId
        ? (triggerIndexByServerId.get(a.triggerMessageId) ?? Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER
      const bTriggerIdx = b.triggerMessageId
        ? (triggerIndexByServerId.get(b.triggerMessageId) ?? Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER
      if (aTriggerIdx !== bTriggerIdx) {
        return aTriggerIdx - bTriggerIdx
      }
    }
    const aId = a.runId ?? ''
    const bId = b.runId ?? ''
    return aId < bId ? -1 : aId > bId ? 1 : 0
  })
}

/** Orders transcript rows by server sequence, with unsent rows (queued, sending, failed) at their send time. */
export function sortTranscriptMessagesChronologically<
  TMessage extends { serverSeq?: number | null; createdAt: string }
>(messages: readonly TMessage[]): readonly TMessage[] {
  return orderTranscriptMessages(messages)
}

/**
 * Anchors every trigger-matched run under its triggering message regardless of state
 * (queued/claimed/working/offline), keeping bottomRuns strictly for unmatched/untriggered runs.
 */
export function partitionAnchoredAgentRuns<
  TRun extends {
    runId?: string
    state: 'queued' | 'claimed' | 'working' | 'offline'
    startedAt?: number | null
    triggerMessageId?: string | null
  }
>(
  messages: readonly { serverId?: string | null; clientId: string }[],
  runs: readonly TRun[]
): {
  byTriggerMessageKey: Map<string, TRun[]>
  bottomRuns: TRun[]
  workingOrderByRunId: Map<string, number>
} {
  const triggerKeyByServerId = new Map<string, string>()
  const triggerIndexByServerId = new Map<string, number>()
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!
    if (message.serverId) {
      triggerKeyByServerId.set(message.serverId, message.clientId)
      triggerIndexByServerId.set(message.serverId, i)
    }
  }
  const byTriggerMessageKey = new Map<string, TRun[]>()
  const rawBottomRuns: TRun[] = []
  const rawActiveWorkingRuns: TRun[] = []
  for (const run of runs) {
    if (run.state !== 'offline') {
      rawActiveWorkingRuns.push(run)
    }
    const anchorKey = run.triggerMessageId
      ? triggerKeyByServerId.get(run.triggerMessageId)
      : undefined
    if (anchorKey) {
      const existing = byTriggerMessageKey.get(anchorKey)
      if (existing) {
        existing.push(run)
      } else {
        byTriggerMessageKey.set(anchorKey, [run])
      }
    } else {
      rawBottomRuns.push(run)
    }
  }
  for (const [key, bucket] of byTriggerMessageKey) {
    if (bucket.length > 1) {
      byTriggerMessageKey.set(key, sortActiveAgentRuns(bucket, triggerIndexByServerId))
    }
  }
  const workingOrderByRunId = new Map<string, number>()
  if (rawActiveWorkingRuns.length >= 2) {
    const sortedWorking = sortActiveAgentRuns(rawActiveWorkingRuns, triggerIndexByServerId)
    for (let i = 0; i < sortedWorking.length; i += 1) {
      const runId = sortedWorking[i]!.runId
      if (runId) {
        workingOrderByRunId.set(runId, i + 1)
      }
    }
  }
  return {
    byTriggerMessageKey,
    bottomRuns: sortActiveAgentRuns(rawBottomRuns, triggerIndexByServerId),
    workingOrderByRunId
  }
}

/**
 * Resolves the immediate trailing Bot reply for an anchored trigger message so single-Bot
 * in-place atomic swap still fires when no later human/other-Bot message intervened.
 */
export function resolveAnchoredAdjacentBotReply<TMessage>(
  messages: readonly TMessage[],
  triggerIndex: number,
  opts: {
    isSystemOrEvent: (msg: TMessage) => boolean
    getMessageKey: (msg: TMessage) => string
    getBotReplyBotId: (msg: TMessage) => string | null
  }
): { replyKey: string | null; replyBotId: string | null } {
  let candidate: TMessage | null = null
  for (let i = triggerIndex + 1; i < messages.length; i += 1) {
    const msg = messages[i]!
    if (opts.isSystemOrEvent(msg)) {
      continue
    }
    if (candidate !== null) {
      return { replyKey: null, replyBotId: null }
    }
    candidate = msg
  }
  if (!candidate) {
    return { replyKey: null, replyBotId: null }
  }
  const replyBotId = opts.getBotReplyBotId(candidate)
  if (!replyBotId) {
    return { replyKey: null, replyBotId: null }
  }
  return {
    replyKey: opts.getMessageKey(candidate),
    replyBotId
  }
}

export function ChatBotWorkingRow({
  botId,
  botName,
  ownerName,
  isOwnOwner = false,
  senderBadge,
  queueOrder = null,
  avatar,
  state,
  startedAt,
  stepLabel,
  offlineAlign = 'default',
  runId,
  inspectBot,
  stopControl
}: {
  botId: string
  botName: string
  ownerName: string
  isOwnOwner?: boolean
  senderBadge?: string | null
  queueOrder?: number | null
  avatar: React.ReactNode
  state: 'queued' | 'claimed' | 'working' | 'offline'
  startedAt: number | null
  stepLabel: string | null
  offlineAlign?: 'default' | 'bubble' | 'right'
  runId: string
  /** The bot whose steps show under this row, for its owner alone; absent for everyone else. */
  inspectBot?: Bot
  /** Stops the run; absent where it is not a server's run. */
  stopControl?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const traceOpen = useOpenBotRunTraces((traces) => traces.runIds.has(runId)) && inspectBot != null

  if (state === 'offline') {
    const selfOwner = isOwnOwner || ownerName === t('people.chat.you', 'You')
    return (
      <div
        data-agent-run-offline={botId}
        className={cn(
          'group/agent-run flex items-center gap-1.5 text-xs text-muted-foreground',
          offlineAlign === 'bubble' && 'pl-8.5',
          offlineAlign === 'right' && 'justify-end'
        )}
      >
        <WifiOff className="size-3.5 shrink-0" aria-hidden />
        <span>
          {selfOwner
            ? t(
                'bots.groups.botOfflineNoticeOwn',
                '{{bot}} is offline. Open Knotport on the computer that hosts it.',
                { bot: botName }
              )
            : t(
                'bots.groups.botOfflineNotice',
                '{{bot}} is offline. Ask {{owner}} to open Knotport on the computer that hosts it.',
                { bot: botName, owner: ownerName }
              )}
        </span>
        {stopControl}
      </div>
    )
  }

  return (
    <div data-agent-run-progress={botId} className={cn('group/agent-run', CHAT_MESSAGE_ROW_CLASS)}>
      <div className={CHAT_MESSAGE_AVATAR_SLOT_CLASS}>{avatar}</div>
      <div className={CHAT_MESSAGE_COLUMN_CLASS}>
        <div className={CHAT_MESSAGE_HEADER_CLASS}>
          <span className={CHAT_MESSAGE_SENDER_NAME_CLASS}>{botName}</span>
          {senderBadge ? <span className={CHAT_MESSAGE_BADGE_CLASS}>{senderBadge}</span> : null}
          {queueOrder != null && queueOrder >= 1 ? (
            <span data-agent-run-order={queueOrder} className={CHAT_MESSAGE_BADGE_CLASS}>
              {t('bots.groups.queuePosition', 'Queue {{position}}', { position: queueOrder })}
            </span>
          ) : null}
        </div>
        <div className="flex min-h-8 items-center gap-1.5 px-0.5">
          <NativeChatWorkingStatus
            loader={nativeChatLoaderState({
              kind: 'run',
              stage: state === 'working' ? 'working' : 'queued'
            })}
            startedAt={startedAt}
            stepLabel={stepLabel}
            pendingLabel={state === 'queued' ? t('bots.groups.starting', 'Starting…') : undefined}
            compact
            // Ahead of the step, whose changing words would move Stop under a click on View run.
            beforeStep={
              inspectBot ? (
                <span className="mx-0.5 flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant={traceOpen ? 'theme-accent-soft' : 'secondary-pill'}
                    size="xs"
                    data-agent-run-inspect=""
                    aria-expanded={traceOpen}
                    aria-label={
                      traceOpen
                        ? t('bots.sharedSession.hideRunOf', 'Hide {{bot}}’s live run', {
                            bot: botName
                          })
                        : t('bots.sharedSession.viewRunOf', 'View {{bot}}’s live run', {
                            bot: botName
                          })
                    }
                    onClick={() => setBotRunTraceOpen(runId, !traceOpen)}
                  >
                    {traceOpen
                      ? t('bots.sharedSession.hideRun', 'Hide run')
                      : t('bots.sharedSession.viewRun', 'View run')}
                    <ChevronDown
                      className={cn(
                        'size-3 transition-transform motion-reduce:transition-none',
                        traceOpen && 'rotate-180'
                      )}
                    />
                  </Button>
                  {stopControl}
                </span>
              ) : null
            }
          />
          {inspectBot ? null : stopControl}
        </div>
        {inspectBot ? (
          // Full width, or the longest command would size the block past the column.
          <div className="w-full min-w-0">
            <NativeChatExpandable open={traceOpen}>
              <Suspense fallback={null}>
                <BotRunTrace bot={inspectBot} runId={runId} />
              </Suspense>
            </NativeChatExpandable>
          </div>
        ) : null}
      </div>
    </div>
  )
}
