import type { BotConversationModelPolicy } from '../../../shared/bots/bot-model-chain'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'

/** The owner's local pick for the bot in the conversation, a group or a 1:1 chat alike; a runtime
 *  without the store (a host still starting) leaves the conversation on the bot's own primary and fallbacks. */
export function readConversationModelPolicy(
  runtime: KnotportRuntimeService | null,
  botId: string,
  conversationId: string
): BotConversationModelPolicy | null {
  return runtime && 'botModelPolicies' in runtime
    ? runtime.botModelPolicies.get(botId, conversationId)
    : null
}
