// A Bot item row's hover beside the panel, on the floating scale. A simple item shows its full title
// as a light tip and reads nothing more; one that links work peeks at where it stands: its number and
// title, its status line, a pill per issue, PR and worker, then the newest progress line.
import { getTaskPageGitHubWorkItemStateLabel } from '@/components/task-page/github/listing/task-page-github-work-item-status'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type { BotRef } from '@/lib/bot-hosts'
import { sanitizeChatDisplayTitle } from '../../../../../shared/agent-status/presentation/internal-turn-xml'
import { botItemWorkerRow } from '../../../../../shared/bots/bot-item-link-rows'
import {
  botItemActivityAt,
  type BotItem,
  type BotItemWorkerState
} from '../../../../../shared/bots/bot-items'
import { WorkerStateIcon } from '../BotChatTreeWorkerRow'
import { BotDecisionSummary, useLiveDecision } from './BotDecision'
import { decisionText } from '../../../../../shared/bots/bot-decision-text'
import { gitHubIcon } from './BotItemLinks'
import { BotItemQuestionCard } from './BotItemOwnerAction'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { botItemStatusName } from './bot-item-status-name'
import {
  botItemPeekLatestComment,
  botItemPeekPills,
  botItemPeekReport,
  type BotItemPeekPill
} from './bot-item-hover-tier'

/** A simple item's hover: its whole title, which the row truncates. No read of the item. */
export function BotItemTitleTip({ title }: { title: string }): React.JSX.Element {
  return <span data-bot-item-title-tip="">{title}</span>
}

function workerLabel(state: BotItemWorkerState, t: Translate): string {
  switch (state) {
    case 'working':
      return t('bots.items.peek.workerWorking', 'Worker running')
    case 'completed':
      return t('bots.items.peek.workerCompleted', 'Worker finished')
    case 'failed':
      return t('bots.items.peek.workerFailed', 'Worker failed')
    case 'stopped':
      return t('bots.items.peek.workerStopped', 'Worker stopped')
    case 'unknown':
    case 'missing':
      return t('bots.items.peek.workerUnknown', 'Worker status unknown')
  }
}

const PILL =
  'flex h-5 min-w-0 max-w-full items-center gap-1 rounded-md bg-surface-peek-chip px-1.5 text-xs text-foreground'

function PeekPill({ pill }: { pill: BotItemPeekPill }): React.JSX.Element {
  const t = useTranslate()
  if (pill.kind === 'worker') {
    return (
      <span data-bot-item-peek-pill="worker" className={PILL}>
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          <WorkerStateIcon state={botItemWorkerRow(pill.link).state} />
        </span>
        <span className="truncate">{workerLabel(pill.link.state, t)}</span>
      </span>
    )
  }
  const label =
    pill.type === 'pr'
      ? t('bots.items.link.pr', 'PR #{{number}}', { number: pill.number })
      : t('bots.items.link.issue', 'Issue #{{number}}', { number: pill.number })
  // Open is what a pill means by default; only a draft, merge or close is said.
  const note =
    pill.state && pill.state !== 'open'
      ? getTaskPageGitHubWorkItemStateLabel({ type: pill.type, state: pill.state }, t)
      : null
  return (
    <span data-bot-item-peek-pill={pill.type} className={PILL}>
      {gitHubIcon(pill)}
      <span className="truncate">{label}</span>
      {note ? <span className="shrink-0 text-muted-foreground">{note}</span> : null}
    </span>
  )
}

function chatOrigin(item: BotItem, t: Translate): string {
  return item.chat.kind === 'home'
    ? t('bots.items.homeChat', 'Home Chat')
    : (sanitizeChatDisplayTitle(item.chat.title) ?? t('bots.items.chatFallback', 'Chat'))
}

/** A rich item's hover. The pills and a worker's report come with the list; the item's live read adds
 *  how it closed, your decision, the bot's newest comment or what done means, and turns an open ask
 *  into its question card. A list line leads, so the last line never swaps once the read lands. */
export function BotItemProgressPeek({
  bot,
  item: listed,
  now
}: {
  bot: BotRef
  item: BotItem
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { item, question, answer, events } = useLiveDecision(
    bot,
    listed.uid,
    listed.question?.eventId,
    listed
  )
  if (!item) {
    return null
  }
  if (question) {
    return <BotItemQuestionCard title={item.title} number={item.number} question={question} />
  }
  const { pills, more } = botItemPeekPills(item.links)
  const latest = botItemPeekReport(item.links) ?? botItemPeekLatestComment(events)
  const progress = item.closeNote ? (
    decisionText(item.closeNote)
  ) : answer ? (
    <BotDecisionSummary answer={answer} />
  ) : latest ? (
    decisionText(latest)
  ) : item.doneMeans ? (
    decisionText(item.doneMeans)
  ) : null
  const meta = [
    botItemStatusName(item.status, t),
    chatOrigin(item, t),
    formatUiShortTimeAgo(botItemActivityAt(item, now), intlLocale, now)
  ].join(' · ')
  return (
    <div data-bot-item-peek="">
      <p className="flex min-w-0 gap-1.5 text-sm font-medium text-foreground">
        <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
          #{item.number}
        </span>
        <span className="min-w-0">{item.title}</span>
      </p>
      <p
        data-bot-item-peek-meta=""
        className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-normal text-muted-foreground"
      >
        <BotItemStatusGlyph status={item.status} />
        <span className="min-w-0 truncate">{meta}</span>
      </p>
      {pills.length > 0 ? (
        <ul
          aria-label={t('bots.items.view.links', 'Links')}
          className="mt-2 flex min-w-0 flex-wrap gap-1"
        >
          {pills.map((pill) => (
            <li key={pill.key} className="flex min-w-0 max-w-full">
              <PeekPill pill={pill} />
            </li>
          ))}
          {more > 0 ? (
            <li className="flex h-5 items-center px-1 text-xs tabular-nums text-muted-foreground">
              +{more}
            </li>
          ) : null}
        </ul>
      ) : null}
      {progress ? (
        <p
          data-bot-item-peek-progress=""
          className="mt-1.5 line-clamp-2 text-xs leading-normal text-muted-foreground"
        >
          {progress}
        </p>
      ) : null}
    </div>
  )
}
