import { isBotGroupMemberSession } from './bot-group'
import type { BotChatTreeChat } from './bot-chat-tree'

type Turn = Pick<
  BotChatTreeChat,
  'chatId' | 'turnDone' | 'unread' | 'replyHistory' | 'unseen' | 'manuallyUnread'
>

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
// rolls off the tail. Only a legacy dated completion uses the observed timestamp.
export function unreadBotChat(chat: Turn, receipt?: BotReplyReceipt): number {
  const history = chat.replyHistory
  const minimum = Number(Boolean(chat.manuallyUnread || (chat.unseen && !receipt)))
  if (!history) {
    return Math.max(
      minimum,
      Number(chat.unread && (!chat.turnDone || chat.turnDone.at > (receipt?.at ?? 0)))
    )
  }
  const sequence = history.sequence ?? history.turns.length
  const baseline = history.baseline ?? receipt?.sequence ?? sequence
  return Math.max(
    minimum,
    sequence - Math.max(baseline, receipt?.sequence ?? 0, history.seenThrough ?? 0)
  )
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
