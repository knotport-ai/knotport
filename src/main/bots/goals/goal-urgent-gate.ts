// Whether an urgent proposal may interrupt its owner. Three things must agree: a probe matched a
// condition the goal's owner confirmed, the triage run judged it urgent, and the host checks here.
// Everything else waits for the next digest. Pure.
import {
  OWN_GOAL_HOURS,
  type GoalHours,
  type GoalNews
} from '../../../shared/attention/quiet-hours'
import {
  GOAL_LIMITS,
  goalCalibrating,
  type Goal,
  type GoalFinding,
  type GoalProposal
} from '../../../shared/bots/bot-goals'

export type GoalUrgentHistory = { presentedToday: number; quieted: boolean }

export type GoalUrgentReview =
  | { verdict: 'present' }
  | { verdict: 'digest'; reason: GoalUrgentDowngrade }
  /** Quiet hours: looked at again once they end, if it is still news then. */
  | { verdict: 'wait' }

export type GoalUrgentDowngrade =
  | 'not_a_candidate'
  | 'calibrating'
  | 'stale'
  | 'daily_limit'
  | 'passed_on'

export function reviewUrgentProposal(
  goal: Pick<Goal, 'cadence' | 'observeUntil' | 'status'>,
  proposal: Pick<GoalProposal, 'urgency' | 'expiresAt'>,
  evidence: readonly Pick<GoalFinding, 'urgentCandidate'>[],
  history: GoalUrgentHistory,
  now: number,
  as: GoalNews['as'] = 'questions',
  { quiet }: Pick<GoalHours, 'quiet'> = OWN_GOAL_HOURS
): GoalUrgentReview {
  const digest = (reason: GoalUrgentDowngrade): GoalUrgentReview => ({ verdict: 'digest', reason })
  if (
    goal.status !== 'active' ||
    proposal.urgency !== 'urgent' ||
    !evidence.some((finding) => finding.urgentCandidate)
  ) {
    return digest('not_a_candidate')
  }
  if (goalCalibrating(goal, now)) {
    return digest('calibrating')
  }
  if (proposal.expiresAt !== null && now >= proposal.expiresAt) {
    return digest('stale')
  }
  if (history.quieted) {
    return digest('passed_on')
  }
  if (history.presentedToday >= GOAL_LIMITS.urgentPerGoalPerDay) {
    return digest('daily_limit')
  }
  const news = { as, deadlineAt: proposal.expiresAt }
  if (quiet(goal.cadence, now, news) && !goal.cadence.urgentDuringQuiet) {
    return { verdict: 'wait' }
  }
  return { verdict: 'present' }
}

/** Whether one fact a probe read is one its goal's owner said may be urgent. Every field the
 *  condition names must equal the fact's own; nothing in its text is matched. */
export function matchesUrgentPredicate(
  predicates: readonly { event: string; where?: Record<string, string | number | boolean> }[],
  fact: { event: string; fields: Readonly<Record<string, string | number | boolean | undefined>> }
): boolean {
  return predicates.some(
    ({ event, where }) =>
      event === fact.event &&
      Object.entries(where ?? {}).every(([field, value]) => fact.fields[field] === value)
  )
}
