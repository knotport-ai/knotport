// Goals and proposals as clients read them, without what only the host needs.
import { effectiveGoalAutonomy, type Goal } from '../../../../shared/bots/bot-goals'
import type { GoalProposalView, GoalView } from '../../../../shared/bots/bot-goal-views'
import type { GoalProbe } from '../../../../shared/bots/bot-goal-probes'
import type { GoalPlanView } from '../../../../shared/bots/bot-goal-plans'
import type { RpcContext } from '../core'
import type { GoalPlanReading } from '../../../bots/goals/goal-plan-standing'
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
  proposals: readonly StoredGoalProposal[],
  /** Whether to say what other bots have to do with one: which already had it in hand and under which item,
   *  what it is shown beside, and where only they saw it. */
  others: boolean
): Promise<GoalProposalView[]> {
  const items = await runtime.botItems.existingStore()
  const read = async (uids: readonly string[]) =>
    items ? await Promise.all(uids.map((uid) => items.get(uid))) : []
  const [records, covering] = await Promise.all([
    read(
      proposals.flatMap(({ state, itemUid }) => (state === 'presented' && itemUid ? itemUid : []))
    ),
    read(others ? proposals.flatMap(({ coveredItemUid }) => coveredItemUid ?? []) : [])
  ])
  const coveredBy = new Map(
    covering.flatMap((item) => (item ? [[item.uid, item.ownerBotId] as const] : []))
  )
  const waiting = records.flatMap((item) => (item?.status === 'needs_you' ? [item] : []))
  const views = new Map(
    waiting.length > 0
      ? (await runtime.botItems.views(waiting)).map((view) => [view.uid, view] as const)
      : []
  )
  return proposals.map((proposal) => {
    const item = proposal.itemUid ? views.get(proposal.itemUid) : undefined
    const { coveredItemUid } = proposal
    const botId = coveredItemUid === null ? undefined : coveredBy.get(coveredItemUid)
    return {
      ...proposalView(proposal, others),
      ...(coveredItemUid !== null && botId !== undefined
        ? { coveredBy: { itemUid: coveredItemUid, botId } }
        : {}),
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

export function proposalView(proposal: StoredGoalProposal, others: boolean): GoalProposalView {
  const {
    botId: _bot,
    worktreeId: _worktree,
    alerts: _alerts,
    retiredItemUid: _retiredItemUid,
    retiredItemVersion: _retiredItemVersion,
    retireOwed: _retireOwed,
    startOwed,
    startFailures,
    startAnswer: _startAnswer,
    decisions: _decisions,
    suggestionId: _suggestionId,
    scopeKey: _scopeKey,
    coveredItemUid: _coveredItemUid,
    linksWeak: _linksWeak,
    seenAt: _seenAt,
    endNote: _endNote,
    conflictNote: _conflictNote,
    goalStatus,
    autoAction,
    links,
    othersLinks,
    mergedInto,
    ...view
  } = proposal
  return {
    ...view,
    links: others ? links : links.filter((link) => !othersLinks.includes(link)),
    ...(others ? { mergedInto } : {}),
    // Its goal ended, so nothing can be answered any more, whatever its own row still says.
    ...(goalStatus === 'archived' && view.state === 'presented'
      ? { state: 'withdrawn' as const }
      : {}),
    handledAlone: autoAction !== null,
    ...(startOwed ? { start: startFailures > 0 ? ('failed' as const) : ('starting' as const) } : {})
  }
}

/** A plan as its Superagent's owner reads it. */
export async function planView(
  runtime: RpcContext['runtime'],
  { plan, standing, lines }: GoalPlanReading
): Promise<GoalPlanView> {
  const views = new Map(
    (
      await proposalViews(
        runtime,
        lines.flatMap(({ proposal }) => proposal ?? []),
        true
      )
    ).map((view) => [view.id, view] as const)
  )
  return {
    planId: plan.id,
    botId: plan.botId,
    standing,
    expiresAt: plan.expiresAt,
    snoozeUntil: plan.snoozeUntil,
    lines: lines.map(({ id, botId, action, standing: line, others }) => {
      const proposal = views.get(id)
      return {
        id,
        botId,
        action,
        standing: line,
        ...(proposal ? { proposal } : {}),
        also: others.map((other) => ({ id: other.id, botId: other.botId, title: other.title }))
      }
    })
  }
}
