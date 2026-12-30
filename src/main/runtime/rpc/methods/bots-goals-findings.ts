// What a bot's goals gathered and proposed, over RPC: a bot records and proposes, its owner answers.
import {
  BotFindingLink,
  BotFindingList,
  BotFindingRecord,
  BotProposalDraft,
  BotProposalList,
  BotProposalRespond,
  BotProposalSnooze,
  BotProposalWithdraw
} from '../../../../shared/rpc-contract/bots-goals-params'
import type { GoalProposalsRead } from '../../../../shared/bots/bot-goal-views'
import { BOT_ITEM_SNOOZE_MAX_MS } from '../../../../shared/bots/bot-item-snooze'
import { versionsOf } from '../../../bots/goals/goal-acceptance'
import { besideOnce, draftFacts, takenRefusal } from '../../../bots/goals/goal-draft-facts'
import { closeProposalItem } from '../../../bots/goals/goal-proposal-item'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod, InvalidArgumentError } from '../core'
import { answerProposal, heardOnItems } from './bots-goals-answer'
import { goalOwner, goalReader, goalWriter, readsOthersWork } from './bots-goals-caller'
import { proposalView, proposalViews } from './bots-goals-views'
import { GOAL_PROPOSAL_REFUSALS } from '../../../bots/goals/goal-store-types'

/** What a bot says of its own finding's strength: an ordinary one, whatever it thinks of it. */
const BOT_FINDING_WEIGHT = 1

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
        proposals: await proposalViews(
          context.runtime,
          proposals,
          readsOthersWork(params.callerSessionId, context)
        ),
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
    handler: async ({ callerSessionId, assign, ...input }, context) => {
      const { runtime } = context
      const { bot, sessionId } = goalWriter(callerSessionId, context)
      const cited = await runtime.goals.listFindings(bot.id, { ids: input.evidence, raw: true })
      const checked = await draftFacts(runtime, bot, {
        title: input.title,
        ask: input.ask,
        links: cited.flatMap(({ url }) => url ?? []),
        ...(assign ? { assign } : {})
      })
      if (!checked.ok) {
        throw new InvalidArgumentError(checked.refusal)
      }
      const draft = (tellsBeside: boolean) =>
        runtime.goals.draftProposal(bot.id, input, { ...checked.facts, sessionId, tellsBeside })
      const bots = runtime.bots.list()
      let outcome = await draft(true)
      if (!outcome.ok && outcome.beside) {
        const told = besideOnce(sessionId, outcome.beside, bot, bots)
        if (told !== null) {
          throw new InvalidArgumentError(told)
        }
        outcome = await draft(false)
      }
      if (!outcome.ok) {
        throw new InvalidArgumentError(
          outcome.taken ? takenRefusal(outcome.taken, bot, bots) : outcome.refusal
        )
      }
      return {
        proposal: proposalView(outcome.proposal, readsOthersWork(callerSessionId, context)),
        created: outcome.created
      }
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
      const [proposal] = await heardOnItems(runtime, [params.proposalId])
      if (proposal?.botId !== bot.id) {
        throw new InvalidArgumentError(GOAL_PROPOSAL_REFUSALS.gone)
      }
      const { itemUid } = proposal
      if (itemUid && (await versionsOf(runtime, [proposal]))[itemUid] === null) {
        throw new InvalidArgumentError(GOAL_PROPOSAL_REFUSALS.theirs)
      }
      if (!(await runtime.goals.resolveProposal(proposal.id, 'withdrawn'))) {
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
    handler: (params, context) => answerProposal(params, context)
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
      await heardOnItems(runtime, [proposalId, ...(covers ?? [])])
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
