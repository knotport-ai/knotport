// What the Superagent understood from its owner's words, one line for each proposal it would answer.
// The host keeps the plan and holds Confirm to it: every line is answered as shown here, or none is.
import { Goal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../../shared/bot-types'
import {
  goalPlanLineEnd,
  type GoalPlanLineView,
  type GoalPlanView
} from '../../../../../shared/bots/bot-goal-plans'
import {
  goalExecutorName,
  type GoalPlanCard
} from '../../../../../shared/bots/bot-goal-rollup-cards'
import { proposalOutcome, proposalReachText } from '../../bots/goals/bot-goal-copy'
import { BotProposalAsk } from '../../bots/goals/BotProposalAsk'
import { useGoalPlan } from '../../bots/goals/use-goal-plan'
import { formatBotItemSnoozeTime } from '../../bots/items/bot-item-snooze-time'
import { NativeChatEventRow } from '../messages/events/NativeChatEventRow'
import { NativeChatGoalBotName } from './NativeChatGoalBotName'
import { NativeChatGoalCardSurface } from './NativeChatGoalCardSurface'
import {
  NativeChatGoalMates,
  NativeChatGoalStanding,
  NativeChatGoalUnread
} from './NativeChatGoalRowParts'

type PlannedAction = GoalPlanCard['actions'][number]

export function NativeChatGoalPlanCard({
  card,
  timestamp,
  fallback
}: {
  card: GoalPlanCard
  timestamp: number | null
  fallback: string
}): React.JSX.Element {
  const superagent = useBots().find(({ id }) => id === card.botId)
  return superagent ? (
    <GoalPlan card={card} superagent={superagent} />
  ) : (
    <NativeChatEventRow icon={<Goal className="size-3.5" aria-hidden />} timestamp={timestamp}>
      {fallback}
    </NativeChatEventRow>
  )
}

function headingOf(plan: GoalPlanView | null | undefined, t: Translate): string {
  if (plan === undefined || plan?.standing === 'waiting') {
    return t('bots.goals.plan.title', 'Confirm these answers')
  }
  return plan?.standing === 'confirmed'
    ? t('bots.goals.plan.answered', 'Your answers')
    : t('bots.goals.plan.over', 'Not confirmed')
}

/** Why a plan can't be confirmed any more; null while it can, and once it was. */
function overBecause(
  plan: GoalPlanView | null | undefined,
  bot: string,
  t: Translate
): string | null {
  if (plan === null) {
    return t('bots.goals.plan.unkept', 'This plan is no longer kept. Ask {{bot}} for a new one.', {
      bot
    })
  }
  if (plan?.standing === 'expired') {
    return t(
      'bots.goals.plan.expired',
      'This plan ran out, so nothing was answered. Ask {{bot}} for a new one.',
      { bot }
    )
  }
  return plan?.standing === 'changed'
    ? t(
        'bots.goals.plan.changed',
        'Some of these changed, so nothing was answered. Ask {{bot}} for a new plan.',
        { bot }
      )
    : null
}

function GoalPlan({
  card,
  superagent
}: {
  card: GoalPlanCard
  superagent: Bot
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(60_000)
  const listed = useBots()
  const { plan, failed, offline, sending, canConfirm, confirm, retry } = useGoalPlan(
    superagent,
    card.planId
  )
  const botOf = (id: string): Bot | undefined =>
    listed.find((bot) => bot.hostId === superagent.hostId && bot.id === id)
  const over = overBecause(plan, superagent.name, t)
  const unread = offline || failed
  const waits = plan?.standing === 'waiting' || (plan === undefined && unread)
  return (
    <NativeChatGoalCardSurface heading={headingOf(plan, t)}>
      <ul className="mt-1 divide-y divide-border">
        {card.actions.map((action) => (
          <PlanLine
            key={action.id}
            action={action}
            line={plan?.lines.find(({ id }) => id === action.id)}
            snoozeUntil={card.snoozeUntil ?? 0}
            superagentId={superagent.id}
            botOf={botOf}
            now={now}
          />
        ))}
      </ul>
      {over || waits || unread ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 pt-3">
          {waits ? (
            <Button size="xs-answer" disabled={sending || !canConfirm} onClick={confirm}>
              {t('bots.goals.plan.confirm', 'Confirm')}
            </Button>
          ) : null}
          {unread ? (
            <NativeChatGoalUnread
              botName={superagent.name}
              offline={offline}
              failed={failed}
              onRetry={retry}
            />
          ) : (
            <p className="text-xs leading-[max(18px,1.5em)] text-muted-foreground">
              {over ?? t('bots.goals.plan.line', 'Nothing changes until you confirm.')}
            </p>
          )}
        </div>
      ) : null}
    </NativeChatGoalCardSurface>
  )
}

/** How a line stands once there is nothing to confirm in it; null while it waits. */
function lineStanding(
  line: GoalPlanLineView | undefined,
  now: number,
  t: Translate
): string | null {
  switch (line ? goalPlanLineEnd(line, now) : null) {
    case 'outcome':
      return line?.proposal ? proposalOutcome(line.proposal, t) : null
    case 'snoozed':
      return t('bots.goals.plan.snoozed', 'Snoozed')
    case 'answered':
      return t('bots.goals.plan.already', 'Answered')
    case 'archived':
      return t('bots.goals.plan.goalEnded', 'Its goal ended')
    case 'paused':
      return t('bots.goals.plan.goalPaused', 'Its goal is paused')
    case 'unstarted':
      return t('bots.goals.plan.unstarted', 'Did not start')
    case 'changed':
      return t('bots.goals.plan.moved', 'Changed since')
    case 'gone':
      return t('bots.goals.outcome.withdrawn', 'No longer applies')
    case null:
      return null
  }
}

function PlanLine({
  action: { botId, botName, title, action, also, assignee },
  line,
  snoozeUntil,
  superagentId,
  botOf,
  now
}: {
  action: PlannedAction
  /** As its host holds it now; undefined until it is read. */
  line: GoalPlanLineView | undefined
  snoozeUntil: number
  superagentId: string
  botOf: (id: string) => Bot | undefined
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const words: Record<PlannedAction['action'], string> = {
    accept: t('bots.goals.goAhead', 'Go ahead'),
    not_now: t('bots.goals.notNow', 'Not now'),
    snooze: t('bots.goals.snoozeUntil', 'Snooze until {{when}}', {
      when: formatBotItemSnoozeTime(snoozeUntil, now)
    })
  }
  const proposal = line?.proposal
  const settled = lineStanding(line, now, t)
  const starts = action === 'accept' && settled === null && proposal
  const executor = goalExecutorName({ botId, botName, assignee }, (id) => botOf(id)?.name)
  return (
    <li className="flex min-w-0 flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
      <div className="flex min-w-0 items-baseline gap-2 text-xs leading-[max(18px,1.5em)] text-muted-foreground">
        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className={cn(!settled && 'font-medium text-foreground')}>{words[action]}</span>
          {' · '}
          <NativeChatGoalBotName bot={botOf(botId)} name={botName} quiet />
          {starts ? (
            <span title={t('bots.goals.radius.never', 'Nothing is merged or sent without you.')}>
              {` · ${proposalReachText(starts, executor, t)}`}
            </span>
          ) : null}
        </p>
        {settled ? (
          <NativeChatGoalStanding
            text={settled}
            proposal={proposal}
            botId={botId}
            botOf={botOf}
            superagentId={superagentId}
          />
        ) : null}
      </div>
      <p
        className={cn(
          'text-sm leading-[max(18px,1.44em)] [overflow-wrap:anywhere]',
          settled ? 'text-muted-foreground' : 'font-medium'
        )}
      >
        {proposal?.title ?? title}
      </p>
      {starts ? <BotProposalAsk proposal={starts} /> : null}
      {settled === null || line?.standing === 'applied' ? (
        <NativeChatGoalMates
          mates={(also ?? []).map((mate) => ({
            id: mate.id,
            title: mate.title,
            botName: botOf(mate.botId)?.name ?? mate.botName,
            outcome: null
          }))}
        />
      ) : null}
    </li>
  )
}
