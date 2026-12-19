// A bot's model policy in one conversation: read and set only by its owner, on the computer that
// runs the bot, and never sent to the conversation's server.
import * as z from 'zod'
import { BotConversationModelPolicySchema } from '../bots/bot-model-chain'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

const ConversationId = lazyZodSchema(() =>
  requiredString('Missing conversation id').pipe(z.string().max(256))
)

export const BotGroupModelPolicyGet = lazyZodSchema(() =>
  z
    .object({
      botId: requiredString('Missing bot id'),
      conversationId: ConversationId
    })
    .strict()
)

export const BotGroupModelPolicySet = lazyZodSchema(() =>
  z
    .object({
      botId: requiredString('Missing bot id'),
      conversationId: ConversationId,
      /** `inherit` removes the conversation's own pick, so it follows the bot again. */
      policy: BotConversationModelPolicySchema
    })
    .strict()
)

export type BotGroupModelPolicySetParams = z.infer<typeof BotGroupModelPolicySet>
