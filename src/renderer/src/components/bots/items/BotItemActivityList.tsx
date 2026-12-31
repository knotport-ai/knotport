import { useCallback, useContext } from 'react'
import { Play } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { agentTypeToIconAgent } from '../../../../../shared/agent-status/presentation/agent-type-icon-agent'
import { formatAgentTypeLabel } from '../../../../../shared/agent-status/presentation/agent-type-label'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import {
  botItemActivity,
  botItemLiveAskKey,
  botItemWaitEntryKey,
  botItemWorkerStopReason,
  type BotItemActivityEntry
} from '../../../../../shared/bots/bot-item-activity'
import { isBotItemCheckBack } from '../../../../../shared/bots/bot-item-wake'
import { BotItemCheckBackRow } from './BotItemCheckBackRow'
import { BotItemCommentCard } from './BotItemCommentCard'
import { MirroredTaskCard } from './MirroredTaskCard'
import type { MirroredQuestion } from './BotItemSharedActivity'
import { BotItemWaitCard } from './BotItemWaitCard'
import { revealBotItemComment } from './bot-item-comment-reveal'
import {
  BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE,
  BOT_ITEM_COMMENT_SLOT_ATTRIBUTE,
  useBotItemActivityWindow
} from './use-bot-item-activity-window'
import type { BotItemQuickReplyActions } from './use-bot-item-question-steps'
import {
  BotItemActivityCard,
  BotItemDirectory,
  BotItemOwnFaceProvider
} from './BotItemActivityCard'
import { BOT_ITEM_ACTOR, BOT_ITEM_EVENT_BODY, BotItemEventCard } from './BotItemEventCard'
import { isBotItemTextEdit } from './BotItemEditCard'
import type { BotItemPendingComments } from '../../../../../shared/bots/bot-item-pending-comments'
import { botItemPendingWordsBesideAnswers } from '../../../../../shared/bots/bot-item-sent-answers'
import { NATIVE_CHAT_QUOTE_SOURCE_PROPS } from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { NativeChatMessageTimestamp } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'

type WorkerEntry = Extract<BotItemActivityEntry, { kind: 'worker' }>
/** A Waiting item's card: in its move to Waiting's place, or when the wait was set while that move is
 *  on a page not loaded yet. */
type WaitRow = { kind: 'wait'; key: string; at: number; text: string }

function workerAgentMonogram(agent: string): string {
  const parts = agent
    .trim()
    .split(/[\s_-]+/)
    .map((part) => part.replace(/[^A-Za-z0-9]/g, ''))
    .filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase()
  }
  const word = parts[0] ?? ''
  return word.slice(0, 2).toUpperCase() || '?'
}

function WorkerProviderIcon({ agent }: { agent: unknown }): React.JSX.Element {
  // The desktop renderer does not parse the schema, so a non-string agent must be handled here.
  const trimmed = typeof agent === 'string' ? agent.trim() : undefined
  const knownOrCustom = trimmed && trimmed !== 'unknown' ? trimmed : null
  const iconAgent = agentTypeToIconAgent(knownOrCustom)
  const name = iconAgent
    ? getAgentLabel(iconAgent)
    : knownOrCustom
      ? formatAgentTypeLabel(knownOrCustom)
      : undefined
  return (
    <span
      className="flex h-[18px] w-5 shrink-0 items-center justify-center bg-[var(--bot-item-surface,var(--sidebar))] group-hover/worker-start:bg-transparent"
      role={name ? 'img' : undefined}
      title={name}
      aria-label={name}
    >
      {iconAgent ? (
        <AgentIcon agent={iconAgent} size={14} monochrome />
      ) : knownOrCustom ? (
        // Two-letter 18px/8px chip for logo-less agents (intentionally distinct from the status-row letter icon).
        <span
          className="inline-flex size-[18px] items-center justify-center rounded-[4px] bg-foreground/[0.08] text-[8px] leading-none font-semibold tracking-normal text-current"
          aria-hidden
        >
          {workerAgentMonogram(knownOrCustom)}
        </span>
      ) : (
        <Play className="size-3" aria-hidden />
      )}
    </span>
  )
}

function WorkerStartRow({
  entry,
  actor
}: {
  entry: WorkerEntry
  actor: string
}): React.JSX.Element {
  const t = useTranslate()
  const title = entry.link.title ?? entry.link.ref
  const started = t(
    'bots.items.activity.startedAfterActor',
    `· ${t('bots.items.activity.workerStarted', 'Worker started:')}`,
    { fallbackLng: false }
  )
  return (
    <div
      data-item-activity-event=""
      className="@container/worker-start"
      title={`${actor} ${started} ${title}`}
    >
      <div className="group/worker-start relative grid min-h-6 grid-cols-[20px_minmax(0,1fr)] items-start gap-x-2 rounded-md px-3 py-1 text-xs leading-[18px] text-muted-foreground transition-colors hover:bg-foreground/[0.04] @min-[380px]/worker-start:grid-cols-[20px_minmax(0,1fr)_auto]">
        <WorkerProviderIcon agent={entry.link.agent} />
        <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
          <b className={BOT_ITEM_ACTOR}>{actor}</b> {started}{' '}
          <b className={BOT_ITEM_ACTOR}>{title}</b>
        </span>
        <NativeChatMessageTimestamp
          timestamp={entry.at}
          className="col-start-2 text-2xs leading-4 whitespace-nowrap text-muted-foreground @min-[380px]/worker-start:col-start-3 @min-[380px]/worker-start:pt-px @min-[380px]/worker-start:leading-[18px]"
        />
      </div>
    </div>
  )
}

function WorkerFinishBody({ entry }: { entry: WorkerEntry }): React.JSX.Element {
  const t = useTranslate()
  const title = <b className={BOT_ITEM_ACTOR}>{entry.link.title ?? entry.link.ref}</b>
  const failed = entry.link.state === 'failed' || entry.link.state === 'stopped'
  const reason = botItemWorkerStopReason(entry.link)
  return (
    <>
      {failed
        ? t('bots.items.activity.workerFailed', 'Worker stopped:')
        : t('bots.items.activity.workerFinished', 'Worker finished:')}{' '}
      {title}
      {reason ? ` - ${reason}` : null}
      {entry.link.report ? (
        <span className="mt-0.5 block text-xs leading-[1.45] text-muted-foreground/85">
          {entry.link.report.subject}
        </span>
      ) : null}
    </>
  )
}

// Guessed heights of rows not drawn yet: a clamped comment, a one-line row, an event's card.
const COMMENT_HEIGHT = 150
const LINE_HEIGHT = 28
const EVENT_HEIGHT = 64
// A card's fill over the rail, inside its margins.
const GAP =
  'relative after:absolute after:inset-x-0 after:inset-y-1 after:rounded-xl after:bg-[var(--bot-item-surface,var(--sidebar))]'

export function BotItemActivityList({
  bot,
  item,
  events,
  pending,
  mirrored,
  quickReplies,
  onRevealHistory,
  footer
}: {
  bot: Bot
  item: BotItem
  events: readonly BotItemEvent[]
  /** Last on the rail, after every card: what the bot is doing now. */
  footer?: React.ReactNode
  /** Comments sent from the box the host's read doesn't show yet: last, as they were sent. */
  onRevealHistory?: () => void
  pending?: BotItemPendingComments
  mirrored?: readonly MirroredQuestion[]
  /** What the waiting question's quick replies do; absent where the item takes no comment (deleted). */
  quickReplies?: BotItemQuickReplyActions
}): React.JSX.Element {
  const t = useTranslate()
  const directory = useContext(BotItemDirectory)
  const entries = botItemActivity(item, events)
  const waitKey = botItemWaitEntryKey(item, entries)
  const waitEntry = waitKey === null ? undefined : entries.find((entry) => entry.key === waitKey)
  const liveAskId = botItemLiveAskKey(entries)
  // An edit and a request can share a timestamp. The host records them in order.
  const descriptionEdit = events.findLastIndex(
    ({ kind, data }) =>
      kind === 'edited' &&
      typeof data.fields === 'object' &&
      data.fields !== null &&
      'description' in data.fields
  )
  const latestBotCommentKey =
    entries.findLast(
      (entry) =>
        entry.kind === 'comment' && (entry.event.sender || entry.event.actor.kind === 'bot')
    )?.key ?? null
  // The Waiting card takes its move's place, so a comment made after the move stays below it. A move
  // on a page not loaded yet came before every loaded entry, so ties put the card first.
  const waitRow: WaitRow | null =
    item.status === 'waiting' && item.wait
      ? { kind: 'wait', key: waitKey ?? 'wait', at: item.wait.at, text: item.wait.text }
      : null
  const waitUnloaded = waitRow !== null && waitKey === null
  // Merge by the displayed ask time. Stable ties keep host events in write order.
  // Only actionable questions move after the pending comments, next to the composer.
  const timeline: (BotItemActivityEntry | MirroredQuestion | WaitRow)[] = [
    ...(waitUnloaded ? [waitRow] : []),
    ...entries.map((entry) => (waitRow && entry.key === waitKey ? waitRow : entry)),
    ...(mirrored ?? [])
  ]
  if (waitUnloaded || mirrored?.length) {
    timeline.sort((a, b) => a.at - b.at)
  }
  const history: typeof timeline = []
  const open: typeof timeline = []
  for (const entry of timeline) {
    if (
      entry.kind === 'comment' &&
      entry.waiting &&
      quickReplies?.sent?.has(entry.event.id) &&
      quickReplies.steps?.askId !== entry.event.id
    ) {
      // Only a several-question card stays live until the host confirms the send.
      history.push({ ...entry, waiting: false })
    } else if ('waiting' in entry && entry.waiting) {
      open.push(entry)
    } else {
      history.push(entry)
    }
  }
  const pendingRows = new Map(pending?.shown.map((sending) => [sending.event.id, sending] as const))
  const pendingEntries = Array.from(pendingRows.values(), (sending): BotItemActivityEntry => {
    const { event, intent, requestId } = sending
    const shown = intent && quickReplies?.sent?.get(intent.askId)
    const ask = intent
      ? entries.find((entry) => entry.kind === 'comment' && entry.event.id === intent.askId)
      : undefined
    const onLines =
      intent &&
      shown &&
      ask?.kind === 'comment' &&
      ask.answers &&
      intent.answers.every(
        (words, index) =>
          !words ||
          (shown[index] === words &&
            (!ask.answers?.[index] || (intent.shape.decisions.length > 1 && ask.byOrder?.[index])))
      )
    const beside = onLines ? botItemPendingWordsBesideAnswers(sending) : null
    return {
      kind: 'comment',
      key: requestId ? `request:${requestId}` : event.id,
      at: event.at,
      event,
      waiting: false,
      ...(beside === null ? {} : { beside })
    }
  })
  const shown = [...history, ...pendingEntries, ...open]
  const activityKey = (entry: BotItemActivityEntry | MirroredQuestion | WaitRow) => {
    const request = entry.kind === 'comment' ? entry.event.data.requestId : undefined
    return typeof request === 'string' ? `request:${request}` : entry.key
  }
  const askId = item.waitingAsk ?? item.question?.eventId
  const rows = shown.map((entry) => ({
    key: activityKey(entry),
    estimate:
      (entry.kind === 'event' && !isBotItemTextEdit(entry.event)) ||
      (entry.kind === 'worker' && entry.phase === 'started') ||
      (entry.kind === 'comment' && isBotItemCheckBack(entry.event))
        ? LINE_HEIGHT
        : entry.kind === 'comment' || entry.kind === 'mirrored'
          ? COMMENT_HEIGHT
          : EVENT_HEIGHT,
    // The ask the item opens on and the one being answered hold what the owner picked.
    keep:
      (entry.kind === 'mirrored' && entry.waiting) ||
      (entry.kind === 'comment' &&
        (pendingRows.has(entry.event.id) ||
          entry.waiting ||
          entry.event.id === askId ||
          entry.event.id === liveAskId ||
          entry.event.id === quickReplies?.steps?.askId))
  }))
  const { listRef: list, isDrawn, gapHeight, keepTouched } = useBotItemActivityWindow(rows)
  // A reply's quote leads to its question, focused so Tab goes on from there.
  const jump = useCallback(
    (eventId: string) => {
      onRevealHistory?.()
      revealBotItemComment(list.current, eventId)
    },
    [list, onRevealHistory]
  )
  const activityRow = (
    entry: BotItemActivityEntry | MirroredQuestion | WaitRow
  ): React.JSX.Element => {
    if (entry.kind === 'wait') {
      return (
        <BotItemWaitCard
          bot={bot}
          item={item}
          // Knotport's own move has no face: the card keeps its Waiting glyph.
          event={
            waitEntry?.kind === 'event' && waitEntry.event.actor.kind !== 'knotport'
              ? waitEntry.event
              : undefined
          }
          text={entry.text}
          at={entry.at}
        />
      )
    }
    if (entry.kind === 'mirrored') {
      return <MirroredTaskCard view={entry.view} reciprocal={entry.reciprocal} />
    }
    if (entry.kind === 'comment') {
      if (isBotItemCheckBack(entry.event)) {
        return <BotItemCheckBackRow bot={bot} item={item} event={entry.event} />
      }
      const sending = pendingRows.get(entry.event.id)
      return (
        <BotItemCommentCard
          bot={bot}
          item={item}
          entry={entry}
          localPreviews={sending?.preparation?.previews}
          localFileNames={sending?.preparation?.names}
          failed={
            pending && sending?.failed
              ? {
                  retry: () => pending.retry(entry.event.id),
                  discard: () => pending.discard(entry.event.id)
                }
              : undefined
          }
          onJump={jump}
          liveAskId={liveAskId}
          quickReplies={quickReplies}
          latest={entry.key === latestBotCommentKey}
          descriptionChanged={entry.waiting && descriptionEdit > events.indexOf(entry.event)}
        />
      )
    }
    if (entry.kind === 'worker') {
      const { starterBotId, agent } = entry.link
      const starter =
        starterBotId === bot.id ? bot : starterBotId ? directory.get(starterBotId) : null
      const provider =
        typeof agent === 'string' && agent.trim() && agent !== 'unknown'
          ? formatAgentTypeLabel(agent)
          : t('bots.activity.worker', 'Worker')
      const actor = starter ? `${starter.name} · ${provider}` : provider
      if (entry.phase === 'started') {
        return <WorkerStartRow entry={entry} actor={actor} />
      }
      return (
        <BotItemActivityCard
          avatar={<WorkerProviderIcon agent={agent} />}
          name={actor}
          at={entry.at}
        >
          <div className={BOT_ITEM_EVENT_BODY}>
            <WorkerFinishBody entry={entry} />
          </div>
        </BotItemActivityCard>
      )
    }
    return <BotItemEventCard bot={bot} item={item} event={entry.event} />
  }
  const slots = shown.map((entry, index) => {
    const row = rows[index]!
    const drawn = isDrawn(row, index)
    return (
      <div
        key={row.key}
        {...{ [BOT_ITEM_ACTIVITY_SLOT_ATTRIBUTE]: row.key }}
        {...(entry.kind === 'comment'
          ? { [BOT_ITEM_COMMENT_SLOT_ATTRIBUTE]: entry.event.id }
          : null)}
        // Not drawn: the slot itself is the gap, so the reader anchor holds a node that stays.
        style={drawn ? undefined : { height: gapHeight(row) }}
        className={drawn ? undefined : GAP}
      >
        {drawn ? activityRow(entry) : null}
      </div>
    )
  })
  // The rail runs through the cards' avatar column; each card sits on the panel fill over it.
  return (
    <BotItemOwnFaceProvider bot={bot}>
      <div
        ref={list}
        // Comments and events quote into the item's comment box, as replies do into chat's composer.
        {...NATIVE_CHAT_QUOTE_SOURCE_PROPS}
        onPointerDownCapture={keepTouched}
        onKeyDownCapture={keepTouched}
        onClickCapture={keepTouched}
        className="@container/item-activity relative flex flex-col before:absolute before:inset-y-2 before:left-[21.5px] before:w-px before:bg-foreground/[0.08]"
      >
        {slots}
        {footer}
      </div>
      {shown.some(
        (entry) => entry.kind !== 'worker' && entry.kind !== 'event' && entry.kind !== 'wait'
      ) || pending?.shown.length ? null : (
        <p className="pt-0.5 text-xs leading-[18px] text-muted-foreground">
          {t('bots.items.activity.noComments', 'No comments yet.')}
        </p>
      )}
    </BotItemOwnFaceProvider>
  )
}
