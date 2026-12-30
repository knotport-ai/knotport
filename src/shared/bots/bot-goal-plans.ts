// A plan as its host keeps it: every proposal it would answer, how each stands now, and whether the
// whole of it can still be confirmed. Confirming carries out all of it or none.
import type { GoalPlanAction } from './bot-goal-rollup-cards'
import { proposalSnoozedUntil } from './bot-goal-rollup-row'
import type { GoalProposalView } from './bot-goal-views'

/** How one line stands. Only `waiting` can be confirmed:
 *  - applied: this plan answered it
 *  - unstarted: it was confirmed, and its bot has not started on it: the start is still owed, or was
 *    taken back, or something else does it already
 *  - settled: it was answered, or ended, some other way
 *  - archived: its goal ended
 *  - paused: its goal, or that of one it also answers, is paused
 *  - changed: it is in another briefing now, or its answer would reach other proposals than it says
 *  - gone: its host no longer keeps it */
export const GOAL_PLAN_LINE_STANDINGS = [
  'waiting',
  'applied',
  'unstarted',
  'settled',
  'archived',
  'paused',
  'changed',
  'gone'
] as const
export type GoalPlanLineStanding = (typeof GOAL_PLAN_LINE_STANDINGS)[number]

/** The whole plan: `changed` when any line no longer waits as it says. */
export const GOAL_PLAN_STANDINGS = ['waiting', 'confirmed', 'expired', 'changed'] as const
export type GoalPlanStanding = (typeof GOAL_PLAN_STANDINGS)[number]

export type GoalPlanLineView = {
  id: string
  botId: string
  action: GoalPlanAction
  standing: GoalPlanLineStanding
  /** As it reads now; absent once its host no longer keeps it. */
  proposal?: GoalProposalView
  /** Every other proposal the same answer goes to. */
  also: { id: string; botId: string; title: string }[]
}

export type GoalPlanView = {
  planId: string
  /** The Superagent that drew it up. */
  botId: string
  standing: GoalPlanStanding
  expiresAt: number
  snoozeUntil: number | null
  lines: GoalPlanLineView[]
}

/** What one Confirm did. `already`: an earlier one did it, here or on another device. */
export type GoalPlanConfirmation = {
  outcome: 'confirmed' | 'already' | 'expired' | 'changed'
  plan: GoalPlanView
}

/** What a line of a plan says once there is nothing to confirm in it: how its proposal ended, or that
 *  it is put off, or that it was answered some other time, or why its answer can't go. */
export type GoalPlanLineEnd =
  | 'outcome'
  | 'snoozed'
  | 'answered'
  | Extract<GoalPlanLineStanding, 'unstarted' | 'archived' | 'paused' | 'changed' | 'gone'>

/** Null while it waits. */
export function goalPlanLineEnd(
  {
    standing,
    proposal
  }: Pick<GoalPlanLineView, 'standing'> & {
    proposal?: Pick<GoalProposalView, 'state' | 'item' | 'snoozedUntil'>
  },
  now: number
): GoalPlanLineEnd | null {
  if (standing === 'waiting') {
    return null
  }
  const answered = standing === 'applied' || standing === 'settled'
  if ((answered || standing === 'unstarted') && proposal && proposal.state !== 'presented') {
    return 'outcome'
  }
  if (!answered) {
    return standing
  }
  if (proposal && proposalSnoozedUntil(proposal, now) !== null) {
    return 'snoozed'
  }
  return 'answered'
}
