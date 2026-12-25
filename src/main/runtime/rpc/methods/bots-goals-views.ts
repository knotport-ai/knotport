// Goals and proposals as clients read them, without what only the host needs.
import { effectiveGoalAutonomy, type Goal } from '../../../../shared/bots/bot-goals'
import type { GoalProposalView, GoalView } from '../../../../shared/bots/bot-goal-views'
import type { GoalProbe } from '../../../../shared/bots/bot-goal-probes'
import type { RpcContext } from '../core'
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

/** Proposals with the item each still waits in, which is what a client snoozes. */
export async function proposalViews(
  runtime: RpcContext['runtime'],
  proposals: readonly StoredGoalProposal[]
): Promise<GoalProposalView[]> {
  const items = await runtime.botItems.existingStore()
  const records = items
    ? await Promise.all(
        proposals.flatMap(({ state, itemUid }) =>
          state === 'presented' && itemUid ? [items.get(itemUid)] : []
        )
      )
    : []
  const waiting = records.flatMap((item) => (item?.status === 'needs_you' ? [item] : []))
  const views = new Map(
    waiting.length > 0
      ? (await runtime.botItems.views(waiting)).map((view) => [view.uid, view] as const)
      : []
  )
  return proposals.map((proposal) => {
    const item = proposal.itemUid ? views.get(proposal.itemUid) : undefined
    return {
      ...proposalView(proposal),
      ...(item
        ? {
            item: {
              snoozedUntil: item.snoozedUntil,
              othersLastEventId: item.othersLastEventId
            }
          }
        : {})
    }
  })
}

export function proposalView(proposal: StoredGoalProposal): GoalProposalView {
  const { botId: _bot, worktreeId: _worktree, alerts: _alerts, autoAction, ...view } = proposal
  return { ...view, handledAlone: autoAction !== null }
}
