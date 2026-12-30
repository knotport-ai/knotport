// What a bot's goals gathered and proposed, over RPC: a bot records and proposes, its owner answers.
import {
  BotFindingLink,
  BotFindingList,
  BotFindingRecord,
  BotProposalDraft,
  BotProposalList,
  BotProposalRespond,
  BotProposalSnooze,
  BotProposalWithdraw,
  type BotProposalRespondParams
} from '../../../../shared/rpc-contract/bots-goals-params'
import type { GoalProposalsRead } from '../../../../shared/bots/bot-goal-views'
import { BOT_ITEM_SNOOZE_MAX_MS } from '../../../../shared/bots/bot-item-snooze'
import { carryOutAnswer, settleMovingItems } from '../../../bots/goals/goal-briefed-item'
import { closeProposalItem } from '../../../bots/goals/goal-proposal-item'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { goalOwner, goalReader, goalWriter } from './bots-goals-caller'
import { goalView, proposalView, proposalViews } from './bots-goals-views'
import { ownerActor } from './bots-items-owner-person'
import { GOAL_PROPOSAL_REFUSALS } from '../../../bots/goals/goal-store-types'

/** What a bot says of its own finding's strength: an ordinary one, whatever it thinks of it. */
const BOT_FINDING_WEIGHT = 1

/** What the items of these still owe comes first: an answer their owner gave on one already counts. */
async function letGo(runtime: RpcContext['runtime'], ids: readonly string[]): Promise<void> {
  const changed = await settleMovingItems(runtime, ids)
  changed.forEach((botId) => runtimeGoals(runtime).changed(botId))
}

async function respond(params: BotProposalRespondParams, context: RpcContext) {
  const { runtime } = context
  const { bot, device } = goalOwner(context, params.botId)
  const by = ownerActor(context)
  await letGo(runtime, [params.proposalId, ...(params.covers ?? [])])
  const outcome = await runtime.goals.respond(
    bot.id,
    params.proposalId,
    params.response,
    { kind: 'owner', device },
    params.allowDrafts === true,
    Date.now(),
    { covers: params.covers, by, rollupId: params.rollupId }
  )
  if (!outcome.ok) {
    throw new InvalidArgumentError(outcome.refusal)
  }
  if ('handled' in outcome) {
    return { handled: true, proposal: proposalView(outcome.proposal), goal: null }
  }
  const answered = await carryOutAnswer(runtime, outcome, params.response, by)
  answered.forEach((botId) => runtimeGoals(runtime).changed(botId))
  // Read again: a yes says whether its item is there, or still to be made.
  const proposal = await runtime.goals.proposal(outcome.proposal.id)
  return {
    handled: false,
    proposal: proposalView(proposal ?? outcome.proposal),
    goal: outcome.goal ? goalView(outcome.goal, Date.now()) : null
  }
}

export const BOT_GOAL_FINDING_METHODS = [
  defineMethod({
    name: 'bots.findings.record',
    permission: 'workspace',
    share: 'not-shared',
    params: BotFindingRecord,
    handler: async ({ callerSessionId, ...input }, context) => {
      const { bot } = goalWriter(callerSessionId, context)
      const outcome = await context.runtime.goals.recordBotFinding(bot.id, {
        ...input,
        weight: BOT_FINDING_WEIGHT,
        occurredAt: Date.now()
      })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      return { findingId: outcome.findingId, created: outcome.created }
    }
  }),
  defineMethod({
    name: 'bots.findings.link',
    permission: 'workspace',
    share: 'not-shared',
    params: BotFindingLink,
    handler: async (params, context) => {
      const { bot } = goalWriter(params.callerSessionId, context)
      const outcome = await context.runtime.goals.clusterFindings(
        bot.id,
        params.findingIds,
        params.clusterId
          ? { clusterId: params.clusterId }
          : params.title
            ? { title: params.title }
            : {}
      )
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      return { clusterId: outcome.clusterId }
    }
  }),
  defineMethod({
    name: 'bots.findings.list',
    permission: 'workspace',
    share: 'not-shared',
    params: BotFindingList,
    handler: async (params, context) => {
      const bot = goalReader(params, context)
      const { goalId, clusterId, proposalId, raw, limit } = params
      return {
        findings: await context.runtime.goals.listFindings(bot.id, {
          ...(goalId ? { goalId } : {}),
          ...(clusterId ? { clusterId } : {}),
          ...(proposalId ? { proposalId } : {}),
          raw: raw ?? false,
          limit: limit ?? 50
        })
      }
    }
  }),
  defineMethod({
    name: 'bots.proposals.list',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalList,
    handler: async (params, context) => {
      const bot = goalReader(params, context)
      const { goalId, ids } = params
      const proposals = await context.runtime.goals.listProposals(bot.id, {
        ...(goalId ? { goalId } : {}),
        // Named ones are read however they ended; otherwise only what waits for an answer.
        ...(ids ? { ids } : { states: ['presented'] })
      })
      const found = new Set(proposals.map(({ id }) => id))
      const read: GoalProposalsRead = {
        proposals: await proposalViews(context.runtime, proposals),
        ...(ids ? { missing: ids.filter((id) => !found.has(id)) } : {})
      }
      return read
    }
  }),
  defineMethod({
    name: 'bots.proposals.draft',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalDraft,
    handler: async ({ callerSessionId, ...input }, context) => {
      const { bot, sessionId } = goalWriter(callerSessionId, context)
      const outcome = await context.runtime.goals.draftProposal(bot.id, input, { sessionId })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      return { proposal: proposalView(outcome.proposal), created: outcome.created }
    }
  }),
  defineMethod({
    name: 'bots.proposals.withdraw',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalWithdraw,
    handler: async (params, context) => {
      const { runtime } = context
      const { bot } = goalWriter(params.callerSessionId, context, true)
      const proposal = await runtime.goals.proposal(params.proposalId)
      if (
        proposal?.botId !== bot.id ||
        !(await runtime.goals.resolveProposal(proposal.id, 'withdrawn'))
      ) {
        throw new InvalidArgumentError(GOAL_PROPOSAL_REFUSALS.gone)
      }
      await closeProposalItem(runtime, proposal, 'withdrawn', params.reason)
      runtimeGoals(runtime).changed(bot.id)
      return { withdrawn: true }
    }
  }),
  defineMethod({
    name: 'bots.proposals.respond',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalRespond,
    handler: respond
  }),
  defineMethod({
    name: 'bots.proposals.snooze',
    permission: 'workspace',
    share: 'not-shared',
    params: BotProposalSnooze,
    handler: async ({ botId, proposalId, until, covers, rollupId }, context) => {
      const { runtime } = context
      const { bot, device } = goalOwner(context, botId)
      const now = Date.now()
      const ahead = until === null ? 0 : until - now
      if (until !== null && (ahead <= 0 || ahead > BOT_ITEM_SNOOZE_MAX_MS)) {
        throw new InvalidArgumentError('Snooze until a time in the next year.')
      }
      const actor = { kind: 'owner', device } as const
      await letGo(runtime, [proposalId, ...(covers ?? [])])
      const snoozed = await runtime.goals.snoozeProposal(bot.id, proposalId, until, actor, now, {
        covers,
        rollupId
      })
      if (!snoozed.ok) {
        throw new InvalidArgumentError(snoozed.refusal)
      }
      new Set(snoozed.changed).forEach((changed) => runtimeGoals(runtime).changed(changed))
      return { snoozed: true }
    }
  })
]
