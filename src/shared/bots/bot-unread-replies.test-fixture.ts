import { isBotGroupMemberSession } from './bot-group'
import {
  botReplyReceiptKey,
  replyPane,
  unreadBotChat,
  type BotReplyReceipts,
  type BotReplyTurn
} from './bot-unread-replies'

/** What several reads of one bot's chats add up to, each pane once. */
export function countBotReplies(
  hostId: string,
  chats: readonly BotReplyTurn[],
  receipts: BotReplyReceipts
): number {
  const counts = new Map<string, number>()
  for (const chat of chats) {
    if (isBotGroupMemberSession(chat.chatId)) {
      continue
    }
    const key = botReplyReceiptKey(hostId, replyPane(chat))
    counts.set(key, Math.max(counts.get(key) ?? 0, unreadBotChat(chat, receipts[key])))
  }
  return [...counts.values()].reduce((sum, count) => sum + count, 0)
}
