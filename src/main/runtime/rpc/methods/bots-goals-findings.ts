// What a bot's goals gathered and proposed, over RPC: a bot records and proposes, its owner answers.
import {
  BotFindingLink,
  BotFindingList,
  BotFindingRecord,
  BotProposalDraft,
  BotProposalList,
  BotProposalRespond,
  BotProposalWithdraw,
  type BotProposalRespondParams
} from '../../../../shared/rpc-contract/bots-goals-params'
import { answerProposalItem, closeProposalItem } from '../../../bots/goals/goal-proposal-item'
import { settleSuggestionOfProposal } from '../../../bots/goals/goal-suggestion-mirror'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { goalOwner, goalReader, goalWriter } from './bots-goals-caller'
import { goalView, proposalView, proposalViews } from './bots-goals-views'
import { ownerActor } from './bots-items-owner-person'
import { GOAL_PROPOSAL_REFUSALS } from '../../../bots/goals/goal-store-types'

/** What a bot says of its own finding's strength: an ordinary one, whatever it thinks of it. */
const BOT_FINDING_WEIGHT = 1

async function respond(params: BotProposalRespondParams, context: RpcContext) {
  const { runtime } = context
  const { bot, device } = goalOwner(context, params.botId)
  const outcome = await runtime.goals.respond(
    bot.id,
    params.proposalId,
    params.response,
    { kind: 'owner', device },
    params.allowDrafts === true
  )
  if (!outcome.ok) {
    throw new InvalidArgumentError(outcome.refusal)
  }
  if ('handled' in outcome) {
    return { handled: true, proposal: proposalView(outcome.proposal), goal: null }
  }
  await answerProposalItem(runtime, outcome.proposal, params.response, ownerActor(context))
  settleSuggestionOfProposal(runtime, outcome.proposal, params.response)
  runtimeGoals(runtime).changed(bot.id)
  return {
    handled: false,
    proposal: proposalView(outcome.proposal),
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
      return {
        proposals: await proposalViews(
          context.runtime,
          await context.runtime.goals.listProposals(bot.id, {
            ...(goalId ? { goalId } : {}),
            // Named ones are read however they ended; otherwise only what waits for an answer.
            ...(ids ? { ids } : { states: ['presented'] })
          })
        )
      }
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
  })
]
