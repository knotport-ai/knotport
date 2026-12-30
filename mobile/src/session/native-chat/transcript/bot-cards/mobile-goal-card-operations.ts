// The RPCs a briefing's card and a plan's call: how each proposal stands, and its owner's answer to the
// bot that made it.
import * as z from 'zod'
import {
  GOAL_PLAN_LINE_STANDINGS,
  GOAL_PLAN_STANDINGS
} from '../../../../../../src/shared/bots/bot-goal-plans'
import { GOAL_PROPOSAL_STATES } from '../../../../../../src/shared/bots/bot-goals'
import {
  bindDeferredRpcOperation,
  defineRpcOperation
} from '../../../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../../../transport/rpc/rpc-operation-result-reader'

const MobileProposalSchema = z.looseObject({
  id: z.string(),
  title: z.string(),
  why: z.string(),
  ask: z.string().catch(''),
  state: z.enum(GOAL_PROPOSAL_STATES),
  handledAlone: z.boolean().catch(false),
  // Another way of not having started yet is still not started.
  start: z.enum(['starting', 'failed']).optional().catch('starting'),
  // Its words are the phone's own, so a place or an outcome this build doesn't know goes unsaid.
  blastRadius: z
    .looseObject({
      where: z.looseObject({
        kind: z.string(),
        repo: z.string().optional(),
        branch: z.string().optional(),
        name: z.string().optional()
      }),
      onAccept: z.string()
    })
    .nullable()
    .catch(null),
  item: z
    .looseObject({ snoozedUntil: z.number().nullable(), othersLastEventId: z.string() })
    .optional()
    .catch(undefined),
  rollupId: z.string().nullable().optional(),
  snoozedUntil: z.number().nullable().optional(),
  mergedInto: z.string().nullable().optional(),
  /** The bot a Superagent named to start on it; an older host always has the one that proposed it. */
  assigneeBotId: z.string().nullable().optional().catch(null),
  /** The open item that was already about the same, for one that ended because of it. */
  coveredBy: z.looseObject({ botId: z.string() }).optional().catch(undefined)
})
export type MobileProposal = z.infer<typeof MobileProposalSchema>

/** A plan as its host holds it. One that stands in a way this build doesn't know can't be confirmed here. */
const MobileGoalPlanSchema = z.looseObject({
  standing: z.enum(GOAL_PLAN_STANDINGS).catch('changed'),
  lines: z.array(
    z.looseObject({
      id: z.string(),
      standing: z.enum(GOAL_PLAN_LINE_STANDINGS).catch('changed'),
      proposal: MobileProposalSchema.optional().catch(undefined)
    })
  )
})
export type MobileGoalPlan = z.infer<typeof MobileGoalPlanSchema>

export const planRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.proposals.plan',
    method: 'bots.proposals.plan',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'bot-goal-plan',
      z.looseObject({ plan: MobileGoalPlanSchema.nullable() })
    )
  })
)

export const planConfirm = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.proposals.confirmPlan',
    method: 'bots.proposals.confirmPlan',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('bot-goal-plan-confirmed', z.looseObject({ plan: MobileGoalPlanSchema }))
  })
)

export const proposalsRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.proposals.list',
    method: 'bots.proposals.list',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'bot-proposals',
      z.looseObject({
        proposals: z.array(MobileProposalSchema),
        missing: z.array(z.string()).catch([])
      })
    )
  })
)

export const proposalRespond = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.proposals.respond',
    method: 'bots.proposals.respond',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('bot-proposal-answered', z.looseObject({}))
  })
)

export const proposalSnooze = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.proposals.snooze',
    method: 'bots.proposals.snooze',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('bot-proposal-snoozed', z.looseObject({ snoozed: z.boolean() }))
  })
)
