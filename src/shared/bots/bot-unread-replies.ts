import { isBotGroupMemberSession } from './bot-group'
import type { BotChatTreeChat } from './bot-chat-tree'

type Turn = Pick<BotChatTreeChat, 'chatId' | 'turnDone' | 'unread' | 'replyHistory'>

export type BotReplyReceipt = { sequence: number; at: number }
export type BotReplyReceipts = Readonly<Record<string, BotReplyReceipt>>

export function botReplyReceiptKey(hostId: string, paneKey: string): string {
  return JSON.stringify([hostId, paneKey])
}

export function replyPane(chat: Turn): string {
  return chat.replyHistory?.paneKey ?? chat.turnDone?.paneKey ?? chat.chatId
}

// The retained IDs are the tail of a cumulative sequence, independent of the journal cursor.
export function observedBotReply(chat: Turn, turnId: string): BotReplyReceipt | undefined {
  const history = chat.replyHistory
  if (!history) {
    return undefined
  }
  const index = history.turns.findIndex((turn) => turn.id === turnId)
  if (index === -1) {
    return undefined
  }
  return {
    sequence: (history.sequence ?? history.turns.length) - history.turns.length + index + 1,
    at: history.turns[index]!.at
  }
}

// The host retains only the newest IDs. A stored sequence stays exact after its ID
// rolls off the tail. Timestamps bridge legacy hosts and reads ahead of a pending refresh.
export function unreadBotChat(chat: Turn, receipt?: BotReplyReceipt): number {
  const history = chat.replyHistory
  if (!history) {
    return Number(chat.unread && (!chat.turnDone || chat.turnDone.at > (receipt?.at ?? 0)))
  }
  const sequence = history.sequence ?? history.turns.length
  if (!receipt) {
    return sequence
  }
  // A sequence outranks timestamps: two replies can share a millisecond, and host clocks can differ.
  if (history.sequence !== undefined && receipt.sequence > 0) {
    return Math.max(0, sequence - receipt.sequence)
  }
  const tail = history.turns
  const covered = tail.findLastIndex((turn) => turn.at <= receipt.at)
  const inferred = covered === -1 ? 0 : sequence - tail.length + covered + 1
  return Math.max(0, sequence - Math.max(receipt.sequence, inferred))
}

export function countBotReplies(
  hostId: string,
  chats: readonly Turn[],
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
