// The panel's Goals list: what the bot keeps watching, what it proposes, and what it could take on.
import { useTranslate } from '@/i18n/use-translate'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGoalsSummary } from '../../../../../shared/bots/bot-goal-views'
import type { BotUpNext } from '../../../../../shared/bots/bot-look-around'
import { BotUpNextSection } from '../BotUpNextSection'
import { BotGoalCard } from './BotGoalCard'
import { BotGoalSuggestionShelf } from './BotGoalSuggestionShelf'
import { goalTime } from './bot-goal-copy'
import { useBotGoals, useMarkProposalsSeen, useSuggestionsMovedHint } from './use-bot-goals'
import { useGoalRollupRoute } from './use-goal-rollup-target'

export function BotGoalsView({
  bot,
  summary,
  upNext,
  now,
  offline
}: {
  bot: Bot
  summary: BotGoalsSummary | undefined
  upNext: BotUpNext | undefined
  now: number
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { goals: read, failed, retry } = useBotGoals(bot)
  useMarkProposalsSeen(bot.id, summary)
  const moved = useSuggestionsMovedHint(bot.id, upNext !== undefined)
  const goals = read?.goals ?? []
  const briefedBy = useGoalRollupRoute(bot)?.target ?? null
  const hasDefault = goals.some(({ kind }) => kind === 'default')
  const waiting = goals.reduce((sum, goal) => sum + goal.presentedProposals, 0)
  const line = [
    waiting > 0
      ? t('bots.goals.waitingCount', '{{count}} proposals waiting', {
          count: waiting,
          defaultValue_one: '{{count}} proposal waiting'
        })
      : t('bots.goals.nothingWaiting', 'Nothing waiting'),
    read?.nextDigestAt
      ? t('bots.goals.nextDigest', 'next digest {{time}}', {
          time: goalTime(read.nextDigestAt, now)
        })
      : null
  ].filter(Boolean)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-bot-goals="">
      {read && goals.length > 0 ? (
        <p className="px-2 text-xs text-muted-foreground tabular-nums">
          {line.join(' · ')}
          {briefedBy && briefedBy.id !== bot.id ? (
            <>
              {' · '}
              {/* Its name stays with it when the line wraps. */}
              <span className="inline-block max-w-full">
                {t('bots.goals.routedTo', 'Routed to {{bot}}', { bot: briefedBy.name })}
              </span>
            </>
          ) : null}
        </p>
      ) : null}
      {read?.trouble ? (
        <p className="px-2 text-xs leading-[18px] text-muted-foreground tabular-nums">
          {read.trouble.retryAt > now
            ? t('bots.goals.trouble', 'Could not go through new signals. Trying again {{time}}.', {
                time: goalTime(read.trouble.retryAt, now)
              })
            : t('bots.goals.troubleSoon', 'Could not go through new signals. Trying again soon.')}
        </p>
      ) : null}
      {moved ? (
        <p className="px-2 text-xs leading-[18px] text-muted-foreground">
          {t('bots.goals.movedHint', 'Suggestions live here now, under Look around.')}
        </p>
      ) : null}
      {failed ? (
        read !== null ? (
          <div className="px-2">
            <EmptyState
              size="row"
              kind="failed"
              title={t(
                'emptyState.bots.goalsRefreshFailed',
                'Couldn’t refresh goals. Showing the last read.'
              )}
              primaryAction={{
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                onClick: retry
              }}
            />
          </div>
        ) : (
          <div className="px-2">
            <EmptyState
              size="card"
              kind="failed"
              picture={<DuotoneAlertTriangle size={22} />}
              title={t('emptyState.bots.goalsLoadFailed', 'Couldn’t load goals')}
              primaryAction={{
                label: t('emptyState.retry', 'Try again'),
                retry: true,
                onClick: retry
              }}
            />
          </div>
        )
      ) : null}
      {!read && !failed && !offline ? (
        <div
          className="flex flex-col gap-2 px-2 py-1"
          role="status"
          aria-busy="true"
          aria-label={t('emptyState.bots.loadingGoals', 'Loading goals')}
        >
          <Skeleton shape="card" className="h-14 w-full" />
          <Skeleton shape="card" className="h-14 w-full" />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col gap-1">
        {goals.map((goal) => (
          <BotGoalCard
            key={goal.id}
            bot={bot}
            goal={goal}
            {...(goal.kind === 'default' && upNext ? { upNext } : {})}
            now={now}
            offline={offline}
          />
        ))}
      </div>
      {/* Until the host has made the default goal, the bot's suggestions stand by themselves. */}
      {upNext && !hasDefault ? <BotUpNextSection bot={bot} upNext={upNext} /> : null}
      {read ? (
        <BotGoalSuggestionShelf
          bot={bot}
          suggestions={read.suggestions}
          hasGoals={goals.some(({ kind }) => kind === 'custom')}
          offline={offline}
        />
      ) : null}
    </div>
  )
}
