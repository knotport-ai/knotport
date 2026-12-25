// Goals and proposals as clients read them, without what only the host needs.
import { effectiveGoalAutonomy, type Goal } from '../../../../shared/bots/bot-goals'
import type { GoalProposalView, GoalView } from '../../../../shared/bots/bot-goal-views'
import type { GoalProbe } from '../../../../shared/bots/bot-goal-probes'
import type { StoredGoalProbe } from '../../../bots/goals/goal-store-rows'
import type { StoredGoalProposal } from '../../../bots/goals/goal-proposal-row'

export const goalView = (goal: Goal, now: number): GoalView => ({
  ...goal,
  now: effectiveGoalAutonomy(goal, now)
})

export function probeView(probe: StoredGoalProbe): GoalProbe {
  const { goalId: _goal, watermark: _watermark, polledAt: _polled, ...view } = probe
  return view
}

export function proposalView(proposal: StoredGoalProposal): GoalProposalView {
  const { botId: _bot, worktreeId: _worktree, alerts: _alerts, autoAction, ...view } = proposal
  return { ...view, handledAlone: autoAction !== null }
}
