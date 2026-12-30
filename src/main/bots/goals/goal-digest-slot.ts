// When a bot's digest is due, and what it would bring then.
import {
  goalDigestDueAt,
  inQuietHours,
  type GoalDigestDue
} from '../../../shared/bots/bot-goal-cadence'
import { GOAL_LIMITS, type Goal } from '../../../shared/bots/bot-goals'
import type { GoalHostBudget } from './goal-host-spending'
import type { StoredGoalProposal } from './goal-proposal-row'
import { goalBudgetDayStart } from './goal-triage-admission'

/** The slot in force for a bot, and the goals that speak in it. */
export function botDigestDue(
  goals: readonly Goal[],
  now: number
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
        .filter(({ goal, due }) => due.key === latest.key && !inQuietHours(goal.cadence, now))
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
