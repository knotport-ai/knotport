import { isAppleSource } from '../bots/apple-events'
import * as z from 'zod'
import { GOAL_WORK_KINDS } from '../bots/bot-goals'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  LOOK_AROUND_EVERY_CHOICES,
  LOOK_AROUND_FOCUS_MAX_LENGTH,
  SUGGESTION_LIMITS
} from '../bots/bot-look-around'
import { ConnectorContinuationSchema, OFFER_SOURCES } from '../bots/bot-connector-offer'
import { ConfirmBeside } from './bot-item-identifiers'
import { OptionalString, requiredString } from './rpc-param-primitives'

const text = (max: number, missing: string) => z.string().trim().min(1, missing).max(max)

/** `knotport bot suggest`, from a look-around run: the host knows the run by its chat. */
export const BotSuggest = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString('Run this from a look-around run.'),
    title: text(SUGGESTION_LIMITS.title, 'Missing title'),
    why: text(SUGGESTION_LIMITS.why, 'Missing why'),
    ask: text(SUGGESTION_LIMITS.ask, 'Missing ask'),
    link: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => /^https?:\/\//i.test(value), 'The link must be an http(s) URL')
      .optional(),
    /** The bot that would start on it, for the Superagent, which alone hands work to others. */
    assign: OptionalString,
    /** What kind of work it is, so a review and a fix of one thing are told apart. */
    workKind: z.enum(GOAL_WORK_KINDS).optional()
  })
)

/** Dismiss one Up next suggestion. */
export const BotSuggestionAct = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id')
  })
)

/** Start one, with all of it that its owner was shown: started only while that is still what it says. A
 *  client from before these names none, and then only starts what its own bot would do. */
export const BotSuggestionStart = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    suggestionId: requiredString('Missing suggestion id'),
    revision: OptionalString,
    proposalId: OptionalString,
    /** The bot shown to start on it. */
    executorBotId: OptionalString,
    /** The kind of work shown; null where it says none. */
    workKind: z.enum(GOAL_WORK_KINDS).nullable().optional(),
    confirmBeside: ConfirmBeside
  })
)

/** Settings' Look now, and a new bot's onboarding: start a look without waiting for its hours. */
export const BotLookNow = lazyZodSchema(() => z.object({ botId: requiredString('Missing bot id') }))

/** The owner saw the bot's Up next: what it lists stops counting as new. */
export const BotUpNextSeen = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id') })
)

/** `knotport bot look-around set`: the bot changes its own Look around when its owner asks in chat. */
export const BotLookAroundSet = lazyZodSchema(() =>
  z.object({
    /** Absent: the bot whose chat ran the command. */
    botId: OptionalString,
    callerSessionId: OptionalString,
    on: z.boolean().optional(),
    every: z.enum(LOOK_AROUND_EVERY_CHOICES).optional(),
    weekdaysOnly: z.boolean().optional(),
    focus: z.string().trim().max(LOOK_AROUND_FOCUS_MAX_LENGTH).optional()
  })
)

export type BotSuggestParams = z.infer<typeof BotSuggest>
export type BotSuggestionStartParams = z.infer<typeof BotSuggestionStart>
export type BotLookAroundSetParams = z.infer<typeof BotLookAroundSet>

/** `knotport bot connectors --offer`: the bot asks Knotport to show its owner a Connect card in this chat. */
export const BotConnectorOffer = lazyZodSchema(() =>
  z
    .object({
      callerSessionId: requiredString('Run this from your chat.'),
      source: z.enum(OFFER_SOURCES),
      serverId: z.string().trim().min(1).max(256).optional(),
      continuation: ConnectorContinuationSchema.optional(),
      workspace: z.string().trim().min(1).max(200).optional()
    })
    .refine(
      (o) => (o.source === 'mcp' ? Boolean(o.serverId) && !o.workspace : !o.serverId),
      'Use --server-id only with --offer mcp.'
    )
    .refine(
      ({ source, continuation: c }) =>
        !c ||
        (source !== 'webhook' &&
          c.requiredConnectorIds.includes(source) &&
          (!c.requiredConnectorIds.includes('mcp') || source === 'mcp')),
      'Include the offered service in the requirements. For MCP, offer mcp first.'
    )
    .refine((o) => !isAppleSource(o.source) || !o.workspace, 'Apple connectors take no workspace.')
    .refine((offer) => offer.source !== 'google' || offer.workspace === undefined, {
      message: 'Google takes no --workspace.',
      path: ['workspace']
    })
)

export type BotConnectorOfferParams = z.infer<typeof BotConnectorOffer>

export const BotConnectors = lazyZodSchema(() =>
  z.object({
    callerSessionId: requiredString("Run this from a bot's chat.")
  })
)

/** How a bot request on a card in the owner's chat stands. */
export const BotRequestOutcomeParams = lazyZodSchema(() =>
  z.object({
    messageId: requiredString('Missing messageId'),
    /** Asked of an agent on a paired computer: read from this host's own record of the ask. */
    onClient: z.boolean().optional()
  })
)

/** Read a bot's Tidy-up, or start one now. */
export const BotTidyUpAct = lazyZodSchema(() =>
  z.object({ botId: requiredString('Missing bot id') })
)

/** Undo the tidy-up the owner reviewed, by its History row; a newer one is never undone in its place. */
export const BotTidyUpUndo = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    rowId: requiredString('Missing row id')
  })
)
