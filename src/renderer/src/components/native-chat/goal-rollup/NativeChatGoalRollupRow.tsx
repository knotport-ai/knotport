// One thing a briefing asks: whose it is, what and why, and the owner's answer. How it stands is read
// from its own bot, so an answer given anywhere shows here too.
import { useState } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import {
  goalExecutorName,
  type GoalRollupRef,
  type GoalRollupRow
} from '../../../../../shared/bots/bot-goal-rollup-cards'
import {
  goalRollupRowState,
  proposalSnoozedUntil,
  waitsInBriefing
} from '../../../../../shared/bots/bot-goal-rollup-row'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { proposalOutcome, proposalReachText, proposalStarted } from '../../bots/goals/bot-goal-copy'
import { BotProposalAsk } from '../../bots/goals/BotProposalAsk'
import { BotProposalReason } from '../../bots/goals/BotProposalReason'
import { formatBotItemSnoozeTime } from '../../bots/items/bot-item-snooze-time'
import { NativeChatGoalBotName } from './NativeChatGoalBotName'
import { NativeChatGoalRollupAnswers } from './NativeChatGoalRollupAnswers'
import { NativeChatGoalMates, NativeChatGoalStanding } from './NativeChatGoalRowParts'

export type GoalRollupReading = {
  /** The Superagent whose chat this is. */
  superagentId: string
  rollupId: string
  /** The bots on its computer, by id. */
  bots: ReadonlyMap<string, Bot>
  proposals: ReadonlyMap<string, GoalProposalView>
  /** The proposals that may stand another way than shown here. */
  unread: ReadonlySet<string>
  offline: boolean
  now: number
}

const focusOnMount = (node: HTMLElement | null): void => node?.focus({ preventScroll: true })

/** Where one waits that nothing here answers: its own bot's chat, or a briefing after this one. */
const waitsElsewhere = (proposal: GoalProposalView, bot: string, t: Translate): string =>
  proposal.rollupId
    ? t('bots.goals.rollup.later', 'In a later briefing')
    : t('bots.goals.rollup.inChat', 'Waiting in {{bot}}’s chat', { bot })

/** How a proposal stands once there is nothing to decide here; null while it waits. */
function settledAs(
  proposal: GoalProposalView,
  bot: string,
  { rollupId, now }: GoalRollupReading,
  t: Translate
): string | null {
  const outcome = proposalOutcome(proposal, t)
  const snoozedUntil = proposalSnoozedUntil(proposal, now)
  if (outcome === null && snoozedUntil !== null) {
    return t('bots.items.snooze.until', 'Snoozed until {{when}}', {
      when: formatBotItemSnoozeTime(snoozedUntil, now)
    })
  }
  return outcome ?? (waitsInBriefing(proposal, rollupId) ? null : waitsElsewhere(proposal, bot, t))
}

export function NativeChatGoalRollupRow({
  row,
  reading,
  focused = false
}: {
  row: GoalRollupRow
  reading: GoalRollupReading
  /** Its owner just asked to see it whole, with a button that is gone now. */
  focused?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [chosen, setChosen] = useState<string | null>(null)
  const { rollupId, bots, proposals, unread, offline, superagentId, now } = reading
  const { lead, proposal, others, apart, known } = goalRollupRowState(row, rollupId, proposals, {
    chosen,
    unread
  })
  const bot = bots.get(lead.botId)
  const nameOf = (ref: GoalRollupRef): string => bots.get(ref.botId)?.name ?? ref.botName
  const gone = known && !proposal ? t('bots.goals.outcome.withdrawn', 'No longer applies') : null
  const outcome = proposal ? proposalOutcome(proposal, t) : gone
  const standing = proposal ? settledAs(proposal, nameOf(lead), reading, t) : gone
  const title = proposal?.title ?? lead.title
  const executorOf = (ref: GoalRollupRef): string =>
    goalExecutorName(ref, (id) => bots.get(id)?.name)
  return (
    <article
      ref={focused ? focusOnMount : undefined}
      tabIndex={focused ? -1 : undefined}
      data-bot-proposal={lead.id}
      aria-label={title}
      className="flex min-w-0 flex-col gap-0.5 py-2.5 outline-none last:pb-0"
    >
      <div className="flex min-w-0 items-baseline gap-2 text-xs leading-[max(18px,1.5em)] text-muted-foreground">
        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <NativeChatGoalBotName bot={bot} name={lead.botName} />
          {proposal && !proposalStarted(proposal) ? (
            <span title={t('bots.goals.radius.never', 'Nothing is merged or sent without you.')}>
              {` · ${proposalReachText(proposal, executorOf(lead), t)}`}
            </span>
          ) : null}
        </p>
        {standing ? (
          <NativeChatGoalStanding
            text={standing}
            proposal={proposal}
            botId={lead.botId}
            botOf={(id) => bots.get(id)}
            superagentId={superagentId}
          />
        ) : null}
      </div>
      <p
        className={cn(
          'text-sm leading-[max(18px,1.44em)] [overflow-wrap:anywhere]',
          outcome ? 'font-normal text-muted-foreground' : 'font-medium'
        )}
      >
        {title}
      </p>
      {proposal && bot ? (
        <BotProposalReason bot={bot} text={proposal.why} quiet={outcome !== null} />
      ) : null}
      {proposal && outcome === null ? <BotProposalAsk proposal={proposal} /> : null}
      <NativeChatGoalMates
        mates={[
          ...others.map((ref) => ({ ref, outcome: null, proposal: proposals.get(ref.id) })),
          ...apart.map(({ ref, proposal: mate }) => ({
            ref,
            proposal: mate,
            outcome: proposalOutcome(mate, t) ?? waitsElsewhere(mate, nameOf(ref), t)
          }))
        ].map(({ ref, outcome: standsApart, proposal: mate }) => ({
          id: ref.id,
          title: mate?.title ?? ref.title,
          botName: nameOf(ref),
          outcome: standsApart
        }))}
      />
      {bot && proposal && waitsInBriefing(proposal, rollupId) ? (
        <NativeChatGoalRollupAnswers
          // Answers are for just these: one still being sent for others holds none of them.
          key={[lead, ...others].map(({ id }) => id).join()}
          bot={bot}
          proposal={proposal}
          rollupId={rollupId}
          covers={others.map(({ id }) => id)}
          takers={others.map((ref) => ({
            id: ref.id,
            name: executorOf(ref),
            onTake: () => setChosen(ref.id)
          }))}
          unsure={offline || !known}
          now={now}
        />
      ) : null}
    </article>
  )
}
