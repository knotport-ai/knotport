import * as z from 'zod'
import {
  DISCUSSION_MAX_TOPIC_CHARS,
  DISCUSSION_MAX_TURNS,
  DISCUSSION_MIN_TURNS
} from '../conversations/discussion'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalString, requiredString } from './rpc-param-primitives'

/** The calling bot, as the CLI knows it, and the peer bot it names in a shared DM or Group. */
const PEER_BOT_CALL = {
  callerSessionId: OptionalString,
  callerBotId: OptionalString,
  callerCwd: OptionalString,
  fromBotId: OptionalString,
  conversationId: OptionalString,
  toBotId: requiredString('Missing target bot id or name'),
  owner: OptionalString
}

export type PeerBotCallInput = {
  callerSessionId?: string
  callerBotId?: string
  callerCwd?: string
  fromBotId?: string
  conversationId?: string
  toBotId: string
  owner?: string
}

/** Hand off a task or ask a question from the calling Bot to a permitted peer Bot in a shared DM or Group. */
export const BotDelegateParams = lazyZodSchema(() =>
  z.object({
    ...PEER_BOT_CALL,
    subject: requiredString('Missing subject'),
    brief: OptionalString,
    purpose: z.enum(['handoff', 'question']).optional(),
    parentDelegationId: OptionalString
  })
)
export type BotDelegateInput = z.infer<typeof BotDelegateParams>

/** Opens a bounded discussion between the calling Bot and another person's Bot. */
export const BotDiscussParams = lazyZodSchema(() =>
  z.object({
    ...PEER_BOT_CALL,
    topic: requiredString('Missing topic').pipe(
      z
        .string()
        .max(
          DISCUSSION_MAX_TOPIC_CHARS,
          `Keep the topic under ${DISCUSSION_MAX_TOPIC_CHARS} characters; put the rest in --brief.`
        )
    ),
    /** Private to the owner's side: kept on this computer and given to the Bot, never sent. */
    brief: OptionalString,
    maxTurns: z.number().int().min(DISCUSSION_MIN_TURNS).max(DISCUSSION_MAX_TURNS).optional()
  })
)
export type BotDiscussInput = z.infer<typeof BotDiscussParams>
