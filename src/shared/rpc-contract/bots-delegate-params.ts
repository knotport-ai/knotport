import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalString, requiredString } from './rpc-param-primitives'

/** Hand off a task or ask a question from the calling Bot to a permitted peer Bot in a shared DM or Group. */
export const BotDelegateParams = lazyZodSchema(() =>
  z.object({
    callerSessionId: OptionalString,
    callerBotId: OptionalString,
    callerCwd: OptionalString,
    fromBotId: OptionalString,
    conversationId: OptionalString,
    toBotId: requiredString('Missing target bot id or name'),
    owner: OptionalString,
    subject: requiredString('Missing subject'),
    brief: OptionalString,
    purpose: z.enum(['handoff', 'question']).optional(),
    parentDelegationId: OptionalString
  })
)
export type BotDelegateInput = z.infer<typeof BotDelegateParams>
