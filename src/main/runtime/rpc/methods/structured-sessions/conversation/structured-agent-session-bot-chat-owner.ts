import { botOfSession } from '../../../../../bots/bot-session-tabs'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { gatewayMayMessageBotChat } from '../../../../gateway/gateway-bot-chat-access'
import type { RpcContext } from '../../../core'
import { verifiedOwnerChatAuthority } from '../creation/structured-agent-session-gate'

/** The bot this chat belongs to, and whether the caller is the owner in their direct chat with it.
 *  `ownsChat` reads live state each time, so a write can ask again just before it commits. */
export function botChatOwner(
  context: RpcContext,
  host: StructuredAgentSessionHost,
  sessionId: string
) {
  const currentOwner = verifiedOwnerChatAuthority(context)
  const runtime = context.runtime
  const bot = runtime.bots?.enabled?.() ? botOfSession(runtime.bots, sessionId, host) : null
  return {
    bot,
    currentOwner,
    ownsChat: () => !!bot && !!currentOwner?.() && gatewayMayMessageBotChat(runtime, bot, sessionId)
  }
}
