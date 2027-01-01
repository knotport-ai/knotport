// What a chat message in a window is to the rule for what its owner waits for.
import { extractMessageQuote } from '@/components/conversations/message-actions/message-quote-model'
import { threadOf, type ChatTurn } from '../../../../shared/attention/owner-asked'
import type { MessageView } from '../../../../shared/conversations/chat-view'

export const chatTurnOf = (message: MessageView): ChatTurn => ({
  clientId: message.clientId,
  serverId: message.serverId ?? null,
  conversationId: message.conversationId,
  threadId: threadOf(message.metadata),
  sequence: message.serverSeq ?? 0,
  at: Date.parse(message.createdAt),
  senderKind: message.senderKind ?? 'person',
  accountId: message.senderId,
  botId: message.senderBotId ?? null,
  asks: (message.mentions ?? []).flatMap((who) => (who.kind === 'bot' ? [who.botId] : [])),
  answers: message.replyToMessageId ?? extractMessageQuote(message.metadata)?.messageId ?? null
})
