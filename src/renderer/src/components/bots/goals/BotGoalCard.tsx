// One goal: a quiet header with how far it may go, and under it what it proposes, what it reads and
// what it did. The bot's default goal also holds what its looks suggest.
import { useId, useState } from 'react'
import { ChevronRight, Pause, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useNativeChatComposerGlow } from '@/components/native-chat/native-chat-composer-glow'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { GoalListEntry, GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { suggestionTitleKey, type BotUpNext } from '../../../../../shared/bots/bot-look-around'
import { BotUpNextSection } from '../BotUpNextSection'
import { botUpNextGlowScope } from '../bot-up-next-reveal'
import { useBotPanelFold } from '../use-bot-panel-fold'
import { BotGoalAutonomyMenu } from './BotGoalAutonomyMenu'
import { BotProposalCard } from './BotProposalCard'
import { BotRawFindingsSheet } from './BotRawFindingsSheet'
import { endGoal, updateGoal } from './bot-goal-actions'
import { goalSourceText, goalStateLine, goalTime, proposalOutcome } from './bot-goal-copy'
import { useBotGoalDetail } from './use-bot-goals'

const PAST_SHOWN = 5

const textLink =
  'rounded-sm text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50'

export function BotGoalCard({
  bot,
  goal,
  upNext,
  now,
  offline
}: {
  bot: Bot
  goal: GoalListEntry
  /** What the bot's looks suggest, for its default goal. */
  upNext?: BotUpNext
  now: number
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isDefault = goal.kind === 'default'
  // The stored flag flips a card's default: the default goal opens by itself, the others don't.
  const flip = useBotPanelFold(bot.id, `goal:${goal.id}`)
  const revealed = useNativeChatComposerGlow(botUpNextGlowScope(bot.id)) && isDefault
  const open = revealed || flip.open === isDefault
  const bodyId = useId()
  const title = isDefault ? t('settings.bots.lookAround.title', 'Look around') : goal.title
  const paused = goal.status === 'paused'
  const pauseLabel = paused
    ? t('bots.goals.resume', 'Resume {{title}}', { title })
    : t('bots.goals.pause', 'Pause {{title}}', { title })
  return (
    <section data-bot-goal={goal.id} aria-label={title} className="flex min-w-0 flex-col">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 rounded-md px-1 py-1 hover:bg-accent/50">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          className="flex min-w-0 flex-[1_1_120px] items-start gap-1 rounded-sm text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => flip.onOpenChange(!open === isDefault)}
        >
          <ChevronRight
            className={cn(
              'mt-[3px] size-3.5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90'
            )}
            aria-hidden
          />
          <span
            title={title}
            className={cn(
              'min-w-0 flex-1 truncate text-[13px] leading-5 font-semibold',
              paused && 'text-muted-foreground'
            )}
          >
            {title}
          </span>
        </button>
        {/* Together, so a long name in a narrow panel moves both under the title. */}
        <span className="ml-auto flex max-w-full min-w-0 items-center gap-1">
          <BotGoalAutonomyMenu
            goal={goal}
            disabled={offline}
            onChange={(choice) => void updateGoal(bot, goal.id, choice)}
          />
          <Button
            variant="ghost-muted"
            size="icon-xs"
            disabled={offline}
            aria-label={pauseLabel}
            title={pauseLabel}
            onClick={() => void updateGoal(bot, goal.id, { status: paused ? 'active' : 'paused' })}
          >
            {paused ? <Play /> : <Pause />}
          </Button>
        </span>
        <p className="w-full min-w-0 pl-[18px] text-xs leading-4 text-muted-foreground tabular-nums">
          {goalStateLine(goal, now, t)}
        </p>
      </div>
      <div id={bodyId} hidden={!open}>
        {open ? (
          <BotGoalBody bot={bot} goal={goal} upNext={upNext} now={now} offline={offline} />
        ) : null}
      </div>
    </section>
  )
}

function BotGoalBody({
  bot,
  goal,
  upNext,
  now,
  offline
}: {
  bot: Bot
  goal: GoalListEntry
  upNext?: BotUpNext
  now: number
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [raw, setRaw] = useState(false)
  const [ending, setEnding] = useState(false)
  const { value: detail, failed, retry } = useBotGoalDetail(bot, goal.id, true)
  const loading = detail === null && !failed
  // A look's suggestion is also a proposal; while it is listed as one, it is not shown twice.
  const suggested = new Set(upNext?.items.map((item) => suggestionTitleKey(item.title)))
  const proposals = (detail?.proposals ?? []).filter(
    (proposal) => !suggested.has(suggestionTitleKey(proposal.title))
  )
  const presented = proposals.filter(({ state }) => state === 'presented')
  const waiting = proposals.filter(({ state }) => state === 'candidate' || state === 'queued')
  const past = proposals
    .filter(({ resolvedAt }) => resolvedAt !== null)
    .toSorted((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0))
    .slice(0, PAST_SHOWN)
  const sources = [
    ...new Set((detail?.probes ?? []).map((probe) => goalSourceText(probe, t)).filter(Boolean))
  ]
  const isDefault = goal.kind === 'default'
  return (
    // In from both sides to the goal's name and the panel's text, so hairlines end where words do.
    <div className="flex min-w-0 flex-col gap-2 pt-1 pr-2 pb-2 pl-[22px]">
      {isDefault ? null : (
        <p className="text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">
          {goal.intent}
        </p>
      )}
      {loading ? (
        <div
          className="flex flex-col gap-1.5 py-0.5"
          role="status"
          aria-busy="true"
          aria-label={t('emptyState.goals.loadingGoal', 'Loading goal')}
        >
          <Skeleton className="h-3.5 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : failed ? (
        <EmptyState
          size="row"
          kind="failed"
          title={t('emptyState.goals.loadGoalFailed', 'Couldn’t load this goal')}
          primaryAction={{
            label: t('emptyState.retry', 'Try again'),
            retry: true,
            onClick: retry
          }}
        />
      ) : presented.length === 0 &&
        waiting.length === 0 &&
        !upNext &&
        past.length === 0 ? (
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.goals.noProposals', 'No proposals yet')}
        />
      ) : null}
      {presented.length > 0 ? (
        <div className="divide-y divide-border">
          {presented.map((proposal) => (
            <BotProposalCard
              key={proposal.id}
              bot={bot}
              proposal={proposal}
              autonomy={goal.autonomy}
              now={now}
              offline={offline}
            />
          ))}
        </div>
      ) : null}
      {waiting.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('bots.goals.forNextDigest', '{{count}} more for the next digest', {
            count: waiting.length
          })}
        </p>
      ) : null}
      {upNext ? (
        <div className="-mx-2">
          <BotUpNextSection bot={bot} upNext={upNext} />
        </div>
      ) : null}
      {past.length > 0 ? <GoalPast proposals={past} now={now} /> : null}
      {sources.length > 0 ? (
        <p className="text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">
          {t('bots.goals.sources', 'Reads {{sources}}', { sources: sources.join(' · ') })}
        </p>
      ) : null}
      {isDefault ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" className={textLink} onClick={() => setRaw(true)}>
            {t('bots.goals.viewRaw', 'View all raw signals')}
          </button>
          {ending ? (
            <>
              <button
                type="button"
                className={cn(textLink, 'text-foreground')}
                disabled={offline}
                onClick={() => void endGoal(bot, goal.id)}
              >
                {t('bots.goals.endConfirm', 'End it for good')}
              </button>
              <button type="button" className={textLink} onClick={() => setEnding(false)}>
                {t('bots.goals.keep', 'Keep it')}
              </button>
            </>
          ) : (
            <button type="button" className={textLink} onClick={() => setEnding(true)}>
              {t('bots.goals.end', 'End this goal')}
            </button>
          )}
          <BotRawFindingsSheet bot={bot} goal={goal} now={now} open={raw} onOpenChange={setRaw} />
        </div>
      )}
    </div>
  )
}

/** What became of the goal's last few proposals, the ones it handled alone among them. */
function GoalPast({
  proposals,
  now
}: {
  proposals: readonly GoalProposalView[]
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ul>
      {proposals.map((proposal) => (
        <li
          key={proposal.id}
          className="min-w-0 py-0.5 text-xs leading-[18px] text-muted-foreground"
        >
          <span className="block truncate" title={proposal.title}>
            {proposal.title}
          </span>
          <span className="block tabular-nums">
            {proposalOutcome(proposal, t)}
            {proposal.resolvedAt === null ? null : ` · ${goalTime(proposal.resolvedAt, now)}`}
          </span>
        </li>
      ))}
    </ul>
  )
}
