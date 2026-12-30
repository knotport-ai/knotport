// Whether a plan can still be confirmed, worked out from the rows as they are now. A Confirm is held to
// it, and a phone is told only of plans that pass it, so the two never disagree.
import type { GoalPlanLineStanding, GoalPlanStanding } from '../../../shared/bots/bot-goal-plans'
import type { GoalPlanLine, StoredGoalPlan } from './goal-plan-row'
import type { GoalProposalLifecycle } from './goal-proposal-lifecycle'
import type { StoredGoalProposal } from './goal-proposal-row'

export type GoalPlanReading = {
  plan: StoredGoalPlan
  standing: GoalPlanStanding
  /** It waits, but not yet for a Confirm: an item that asked for one of its lines before the briefing
   *  did, or for one that says the same, is still to be let go. */
  moving: boolean
  lines: (GoalPlanLine & {
    standing: GoalPlanLineStanding
    proposal: StoredGoalProposal | null
    others: StoredGoalProposal[]
  })[]
}

type Rows = Pick<GoalProposalLifecycle, 'get' | 'twins' | 'isMoving'>
type OpenStanding = Exclude<GoalPlanLineStanding, 'applied' | 'unstarted'>

/** Whether a proposal waits for its owner in a briefing. */
export function briefedStanding(proposal: StoredGoalProposal | null): OpenStanding {
  if (!proposal) {
    return 'gone'
  }
  // Its goal's end is what ended it, too.
  if (
    proposal.goalStatus === 'archived' &&
    (proposal.state === 'presented' || proposal.state === 'withdrawn')
  ) {
    return 'archived'
  }
  if (proposal.state !== 'presented') {
    return 'settled'
  }
  return proposal.rollupId !== null && proposal.itemUid === null ? 'waiting' : 'changed'
}

/** What a line binds its plan to: how often each proposal it reaches had been put off or brought back. */
export const decisionsOf = (
  reached: readonly Pick<StoredGoalProposal, 'id' | 'decisions'>[]
): GoalPlanLine['decisions'] =>
  Object.fromEntries(reached.map(({ id, decisions }) => [id, decisions]))

/** A line waits only while its proposal is in the same briefing, stands for exactly the same others,
 *  every goal behind them is on, and its owner put none of them off or brought one back since. */
function lineStanding(
  rows: Rows,
  line: GoalPlanLine,
  proposal: StoredGoalProposal | null
): OpenStanding {
  const standing = briefedStanding(proposal?.botId === line.botId ? proposal : null)
  if (standing !== 'waiting' || !proposal) {
    return standing
  }
  const reached = [proposal, ...rows.twins(proposal)]
  if (
    proposal.rollupId !== line.rollupId ||
    reached.length !== line.also.length + 1 ||
    reached.some(({ id, decisions }) => line.decisions[id] !== decisions)
  ) {
    return 'changed'
  }
  return reached.every(({ goalStatus }) => goalStatus === 'active') ? 'waiting' : 'paused'
}

/** What a confirmed line came to. A yes is only carried out once its item is there. */
const confirmedStanding = (plan: StoredGoalPlan, { id }: GoalPlanLine): GoalPlanLineStanding =>
  plan.unstarted.includes(id) ? 'unstarted' : 'applied'

export function goalPlanReading(rows: Rows, plan: StoredGoalPlan, now: number): GoalPlanReading {
  const lines = plan.lines.map((line) => {
    const proposal = rows.get(line.id)
    return {
      ...line,
      standing:
        plan.confirmedAt === null
          ? lineStanding(rows, line, proposal)
          : confirmedStanding(plan, line),
      proposal,
      others: line.also.flatMap((other) => rows.get(other) ?? [])
    } as const
  })
  const standing: GoalPlanStanding =
    plan.confirmedAt !== null
      ? 'confirmed'
      : plan.expiresAt <= now
        ? 'expired'
        : lines.every((line) => line.standing === 'waiting')
          ? 'waiting'
          : 'changed'
  const moving =
    standing === 'waiting' &&
    lines.some(({ proposal, also }) => proposal !== null && rows.isMoving(proposal, also))
  return { plan, standing, moving, lines }
}
