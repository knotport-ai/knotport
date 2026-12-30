// A plan a Superagent drew up from its owner's words: how it stands, and the owner's one Confirm. The
// host holds the whole plan, so a client sends only which one and is told what each line came to.
import type { GoalPlanConfirmation } from '../../../../shared/bots/bot-goal-plans'
import {
  BotProposalPlan,
  BotProposalPlanConfirm,
  type BotProposalPlanConfirmParams
} from '../../../../shared/rpc-contract/bots-goals-params'
import { carryOutAnswer, settleMovingItems } from '../../../bots/goals/goal-briefed-item'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { goalOwner } from './bots-goals-caller'
import { planView } from './bots-goals-views'
import { ownerActor } from './bots-items-owner-person'

async function confirmPlan(
  { botId, planId }: BotProposalPlanConfirmParams,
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
  const outcome = await runtime.goals.confirmPlan(
    bot.id,
    planId,
    { kind: 'owner', device },
    Date.now(),
    actor
  )
  if (!outcome.ok) {
    changed.forEach((id) => runtimeGoals(runtime).changed(id))
    throw new InvalidArgumentError(outcome.refusal)
  }
  outcome.changed.forEach((id) => changed.add(id))
  for (const answer of outcome.answers) {
    try {
      const answered = await carryOutAnswer(runtime, answer, answer.response, actor)
      answered.forEach((id) => changed.add(id))
    } catch (error) {
      // The answers are stored; what follows from one never takes back the others.
      console.warn('[goals] an answer of a plan could not be carried out', error)
    }
  }
  changed.forEach((id) => runtimeGoals(runtime).changed(id))
  // Read again: what started, and what could not yet, is known only now.
  const reading = await runtime.goals.readPlan(bot.id, planId)
  return { outcome: outcome.outcome, plan: planView(reading ?? outcome.reading) }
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
      return { plan: reading && planView(reading) }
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
