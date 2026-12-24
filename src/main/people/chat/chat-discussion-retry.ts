// A retried discussion is signed as the message that asked for it: once for each bot that needs it.
import type {
  BotId,
  ConversationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'

export type RetryDiscussionArgs = {
  conversationId: ConversationId
  messageId: ServerMessageId
  body: string
  botIds: readonly BotId[]
}

export async function discussionRetrySignatures<W>(
  botIds: readonly BotId[],
  signForBot: (botId: BotId) => Promise<{ wire: W } | null | undefined> | null
): Promise<{ ownerCommandSignatures?: Record<string, W> }> {
  const signed = await Promise.all(
    botIds.map(async (botId) => [botId, await signForBot(botId)] as const)
  )
  const signatures = signed.flatMap(([botId, entry]) =>
    entry ? [[botId, entry.wire] as const] : []
  )
  return signatures.length > 0 ? { ownerCommandSignatures: Object.fromEntries(signatures) } : {}
}
