// When a bot's digest is due, and what it would bring then.
import {
  OWN_GOAL_HOURS,
  type GoalHours,
  type GoalNews
} from '../../../shared/attention/quiet-hours'
import { goalDigestDueAt, type GoalDigestDue } from '../../../shared/bots/bot-goal-cadence'
import { GOAL_LIMITS, type Goal } from '../../../shared/bots/bot-goals'
import type { GoalHostBudget } from './goal-host-spending'
import type { StoredGoalProposal } from './goal-proposal-row'
import { goalBudgetDayStart } from './goal-triage-admission'

/** The slot in force for a bot, and the goals that speak in it. `as`: in its own digest, or a briefing. */
export function botDigestDue(
  goals: readonly Goal[],
  now: number,
  as: GoalNews['as'],
  { quiet }: Pick<GoalHours, 'quiet'> = OWN_GOAL_HOURS
): { due: GoalDigestDue; goalIds: ReadonlySet<string> } | null {
  const slots = goals.flatMap((goal) => {
    const due = goal.status === 'active' ? goalDigestDueAt(goal.cadence, now) : null
    return due ? [{ goal, due }] : []
  })
  const latest = slots.toSorted((a, b) => b.due.at - a.due.at)[0]?.due
  if (!latest) {
    return null
  }
  return {
    due: latest,
    goalIds: new Set(
      slots
        .filter(({ goal, due }) => due.key === latest.key && !quiet(goal.cadence, now, { as }))
        .map(({ goal }) => goal.id)
    )
  }
}

/** What the slot in force would bring from one bot. */
export type GoalDigestDraft = {
  key: string
  at: number
  /** Its goals that speak in this slot. */
  goals: readonly Goal[]
  chosen: readonly StoredGoalProposal[]
  /** The one its alert is about; null when none may. */
  alertingId: string | null
}

/** What this computer's day has for urgent cards, whichever goals and bots they come from. */
export const urgentCardBudget = (now: number): GoalHostBudget => ({
  since: goalBudgetDayStart(now),
  count: GOAL_LIMITS.urgentCardsPerDay
})
