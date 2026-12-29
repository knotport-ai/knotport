import * as z from 'zod'
import { BOT_ITEM_STATUSES } from '../bots/bot-items'
import { GOAL_CARD_ROWS } from '../bots/bot-goal-rollup-cards'
import { CHIEF_OF_STAFF_DELEGATION_STATUSES } from '../bots/chief-of-staff-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalBoolean, OptionalString, requiredString } from './rpc-param-primitives'

const sinceField = () =>
  z.union([z.number().int().nonnegative(), z.string().min(1).max(64)]).optional()
const limitField = () => z.number().int().min(1).max(100).optional()

export const CosOverviewParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    since: sinceField(),
    includeConnectorSync: OptionalBoolean
  })
)

export const CosItemsParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    targetBot: OptionalString,
    status: z.enum(BOT_ITEM_STATUSES).optional(),
    since: sinceField(),
    limit: limitField()
  })
)

export const CosSessionsParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    since: sinceField(),
    query: z.string().max(200).optional(),
    agent: z.string().max(64).optional(),
    limit: limitField()
  })
)

export const CosActivityParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    since: sinceField(),
    limit: limitField()
  })
)

export const CosConnectorsParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    since: sinceField(),
    provider: z.string().max(64).optional(),
    sync: OptionalBoolean,
    limit: limitField()
  })
)

export const CosDelegateParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    toBot: requiredString('Missing target bot (--to)'),
    subject: requiredString('Missing subject (--subject)'),
    body: requiredString('Missing body (--body or --body-file)'),
    type: z.enum(['handoff', 'question']).optional(),
    chat: OptionalString,
    item: OptionalString
  })
)

export const CosDelegationsParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    status: z.enum(CHIEF_OF_STAFF_DELEGATION_STATUSES).optional(),
    limit: limitField()
  })
)

export const CosWatermarkParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString,
    advance: OptionalBoolean,
    seenKeys: z.array(z.string().min(1).max(256)).max(500).optional(),
    at: z.number().int().nonnegative().optional()
  })
)

export const CosProposalsParams = lazyZodSchema(() =>
  z.object({ botId: OptionalString, callerSessionId: OptionalString })
)

const proposalIds = () => z.array(z.string().min(1).max(64)).max(GOAL_CARD_ROWS).default([])

/** Strict, so a plan can never carry an answer that is only its owner's to give. */
export const CosProposalsPlanParams = lazyZodSchema(() =>
  z
    .object({
      botId: OptionalString,
      callerSessionId: OptionalString,
      accept: proposalIds(),
      notNow: proposalIds(),
      snooze: proposalIds(),
      snoozeUntil: z.number().int().positive().optional()
    })
    .strict()
    // What one card lists, whichever answers they are.
    .refine(
      ({ accept, notNow, snooze }) =>
        accept.length + notNow.length + snooze.length <= GOAL_CARD_ROWS,
      `A plan takes at most ${GOAL_CARD_ROWS} proposals.`
    )
)
