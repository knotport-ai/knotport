// A plan a Superagent drew up from its owner's words: how it stands, and the owner's one Confirm. The
// host holds the whole plan, so a client sends only which one and is told what each line came to.
import type { GoalPlanConfirmation } from '../../../../shared/bots/bot-goal-plans'
import {
  BotProposalPlan,
  BotProposalPlanConfirm,
  type BotProposalPlanConfirmParams
} from '../../../../shared/rpc-contract/bots-goals-params'
import { BotFailureError } from '../../../../shared/bots/bot-failure-copy'
import { acceptanceOf } from '../../../bots/goals/goal-acceptance'
import {
  carryOutAnswer,
  letGoOfEnded,
  settleMovingItems
} from '../../../bots/goals/goal-briefed-item'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { goalOwner } from './bots-goals-caller'
import { planView } from './bots-goals-views'
import { besideOf } from './bots-items-proposal-yes'
import { ownerActor } from './bots-items-owner-person'

async function confirmPlan(
  { botId, planId, confirmBeside }: BotProposalPlanConfirmParams,
  context: RpcContext
): Promise<GoalPlanConfirmation> {
  const { runtime } = context
  const { bot, device } = goalOwner(context, botId)
  const actor = ownerActor(context)
  const kept = await runtime.goals.readPlan(bot.id, planId)
  const changed = new Set(
    await settleMovingItems(
      runtime,
      kept?.plan.lines.flatMap(({ id, also }) => [id, ...also]) ?? []
    )
  )
  const starts =
    kept?.standing === 'waiting'
      ? kept.lines.flatMap(({ action, proposal }) =>
          action === 'accept' && proposal ? [proposal] : []
        )
      : []
  const known = starts.length > 0 ? await acceptanceOf(runtime, starts) : null
  if (known instanceof BotFailureError) {
    changed.forEach((id) => runtimeGoals(runtime).changed(id))
    throw known
  }
  const outcome = await runtime.goals.confirmPlan(
    bot.id,
    planId,
    { kind: 'owner', device },
    Date.now(),
    actor,
    known?.openItems,
    confirmBeside
  )
  if (!outcome.ok) {
    changed.forEach((id) => runtimeGoals(runtime).changed(id))
    throw outcome.beside ? besideOf(outcome.beside) : new InvalidArgumentError(outcome.refusal)
  }
  outcome.changed.forEach((id) => changed.add(id))
  await letGoOfEnded(runtime, { ended: outcome.ended, kept: [] })
  let refused: BotFailureError | null = null
  for (const answer of outcome.answers) {
    try {
      await carryOutAnswer(runtime, answer, answer.response, actor)
    } catch (error) {
      // The answers are stored; what follows from one never takes back the others.
      console.warn('[goals] an answer of a plan could not be carried out', error)
      refused ??= error instanceof BotFailureError ? error : null
    }
  }
  changed.forEach((id) => runtimeGoals(runtime).changed(id))
  if (refused) {
    // Its bot stopped being able to start in the same moment: that one waits again, and its owner is told.
    throw refused
  }
  // Read again: what started, and what could not yet, is known only now.
  const reading = await runtime.goals.readPlan(bot.id, planId)
  return { outcome: outcome.outcome, plan: await planView(runtime, reading ?? outcome.reading) }
}

export const BOT_GOAL_PLAN_METHODS = [
  defineMethod({
    name: 'bots.proposals.plan',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalPlan,
    handler: async ({ botId, planId }, context) => {
      const { bot } = goalOwner(context, botId)
      const reading = await context.runtime.goals.readPlan(bot.id, planId)
      return { plan: reading && (await planView(context.runtime, reading)) }
    }
  }),
  defineMethod({
    name: 'bots.proposals.confirmPlan',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalPlanConfirm,
    handler: confirmPlan
  })
]
