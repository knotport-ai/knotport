import { Fragment } from 'react'
import StatusIndicator from '@/components/sidebar/workspace-card/surface/StatusIndicator'
import { useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { cn } from '@/lib/class-names'
import { useBotUsageLimitStopIndex } from './use-bot-usage-limit-stops'
import { UsageLimitStopMark } from './BotUsageLimitMark'
import { usageLimitStopText } from '../../../../shared/bots/bot-usage-limit-stop'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import type { Bot } from '../../../../shared/bot-types'
import {
  botChatTreeWorkerIsWorking,
  chatFoldCounts,
  chatFoldSummary,
  chatRunningCount,
  chatWaitingCount,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import { botChatPlace } from '../../../../shared/bots/bot-chat-tree-view'

/** A chat row's second line, as the Chats tab shows it (the `@` list's chat rows too). With
 *  `liveAtEnd`, the chat's live state is left to the line's end (`ChatRowLive`), so the preview stays. */
export function BotChatLine({
  bot,
  chat,
  folded,
  liveAtEnd = false,
  hidePerson = false
}: {
  bot: Bot
  chat: BotChatTreeChat
  folded: boolean
  liveAtEnd?: boolean
  /** A person is picked, so every row is theirs and none names them. */
  hidePerson?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const stop = useBotUsageLimitStopIndex().bySession.get(chat.chatId)
  if (liveAtEnd) {
    return <BotChatPreview bot={bot} chat={chat} hidePerson={hidePerson} />
  }
  if (chat.live === 'replying') {
    return <>{t('bots.chats.replying', 'Replying…')}</>
  }
  const place = botChatPlace(chat)
  if (stop && chat.live === 'idle') {
    return <>{[place, usageLimitStopText(t, stop)].filter(Boolean).join(' · ')}</>
  }
  if (chat.live === 'needs-you') {
    return (
      <>
        {place ? `${place} · ` : null}
        <span className="text-foreground">{t('bots.chats.waiting', 'Waiting for you')}</span>
      </>
    )
  }
  const counts = folded ? chatFoldCounts(chat) : null
  if (counts) {
    return <>{chatFoldSummary(t, counts)}</>
  }
  return <BotChatPreview bot={bot} chat={chat} hidePerson={hidePerson} />
}

/** Where the chat is, whose it is, when it closed, and the last thing said; every row has a line. */
function BotChatPreview({
  bot,
  chat,
  hidePerson
}: {
  bot: Bot
  chat: BotChatTreeChat
  hidePerson: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const closed = chat.closedAt
    ? t('bots.chats.closedOn', 'closed {{date}}', {
        date: uiDateTimeFormat({ month: 'short', day: 'numeric' }).format(chat.closedAt)
      })
    : null
  const preview =
    (chat.preview ? formatPlainTextPreview(chat.preview) || null : null) ??
    (chat.origin === 'home'
      ? t('bots.chats.sayHi', 'Say hi to {{name}}', { name: bot.name })
      : chat.live === 'idle'
        ? t('bots.chats.noMessages', 'No messages yet')
        : null)
  // A teammate's Home is titled by their name already.
  const person = hidePerson || chat.homeOf ? null : (chat.person?.name ?? null)
  const parts: { key: string; node: React.ReactNode }[] = [
    { key: 'place', node: botChatPlace(chat) },
    {
      key: 'person',
      node: person ? <span className="text-foreground/80">{person}</span> : null
    },
    { key: 'closed', node: closed },
    { key: 'preview', node: preview }
  ].filter((part) => part.node)
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={part.key}>
          {index > 0 ? ' · ' : null}
          {part.node}
        </Fragment>
      ))}
    </>
  )
}

/** The preview line's end for the chat itself: replying, waiting for the owner, or stopped on its
 *  usage limit while quiet. */
export function ChatRowLive({ chat }: { chat: BotChatTreeChat }): React.JSX.Element | null {
  const t = useTranslate()
  const stop = useBotUsageLimitStopIndex().bySession.get(chat.chatId)
  if (chat.live === 'replying') {
    return <span className={META}>{t('bots.chats.replying', 'Replying…')}</span>
  }
  if (chat.live === 'needs-you') {
    return (
      <span className={cn(META, 'text-foreground')}>
        {t('bots.chats.waiting', 'Waiting for you')}
      </span>
    )
  }
  return stop ? (
    <span className={cn(META, 'text-status-warning-text')}>{usageLimitStopText(t, stop)}</span>
  ) : null
}

const META = 'flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums'

/** The preview line's end while workers wait or run: "N needs you" with its dot and "N running"
 *  with its spinner (their glyphs alone when narrow), and how many stopped on a usage limit. */
export function ChatRowWork({ chat }: { chat: BotChatTreeChat }): React.JSX.Element | null {
  const t = useTranslate()
  const waiting = chatWaitingCount(chat)
  const { byWorkspace } = useBotUsageLimitStopIndex()
  // A worker stopped on its limit counts as stopped, not running; one asking the owner still waits.
  const stoppedWorkers = [...chat.running, ...chat.finished].filter(
    (worker) =>
      worker.state !== 'needs-you' && worker.worktreeId && byWorkspace.has(worker.worktreeId)
  )
  const stopped = stoppedWorkers.map((worker) => byWorkspace.get(worker.worktreeId!)!)
  const running =
    chatRunningCount(chat) -
    stoppedWorkers.filter(
      (worker) => botChatTreeWorkerIsWorking(worker) && chat.running.includes(worker)
    ).length
  if (waiting + running + stopped.length > 0) {
    const waitingLabel = t('bots.chats.needsYouCount', '{{count}} needs you', { count: waiting })
    const runningLabel = t('bots.chats.runningCount', '{{count}} running', { count: running })
    return (
      <span className="flex shrink-0 items-center gap-2">
        {stopped.length > 0 ? (
          <span className={cn(META, 'text-status-warning-text')}>
            <UsageLimitStopMark stop={stopped[0]!} />
            <span aria-hidden>{stopped.length}</span>
            <span className="sr-only">
              {t('bots.usageLimit.stoppedCount', '{{count}} stopped', { count: stopped.length })}
            </span>
          </span>
        ) : null}
        {waiting > 0 ? (
          <span className={META}>
            <span
              role="img"
              aria-label={waitingLabel}
              className="block size-[7px] rounded-full bg-agent-question"
            />
            <span aria-hidden className="text-agent-question-text @max-[240px]:hidden">
              {waitingLabel}
            </span>
          </span>
        ) : null}
        {running > 0 ? (
          <span className={META}>
            <StatusIndicator status="working" showTooltip={false} aria-label={runningLabel} />
            <span aria-hidden className="@max-[240px]:hidden">
              {runningLabel}
            </span>
          </span>
        ) : null}
      </span>
    )
  }
  return null
}
