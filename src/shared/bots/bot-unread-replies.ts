import type { BotChatTreeChat } from './bot-chat-tree'

export type BotReplyTurn = Pick<
  BotChatTreeChat,
  'chatId' | 'turnDone' | 'unread' | 'replyHistory' | 'unseen' | 'manuallyUnread'
>

export type BotReplyReceipt = { sequence: number; at: number }
export type BotReplyReceipts = Readonly<Record<string, BotReplyReceipt>>

/** Reads only move forward. Two at the same counted reply differ by the quiet ones after it. */
export function botReplyIsLater(next: BotReplyReceipt, than: BotReplyReceipt): boolean {
  return next.sequence === than.sequence ? next.at > than.at : next.sequence > than.sequence
}

export function botReplyReceiptKey(hostId: string, paneKey: string): string {
  return JSON.stringify([hostId, paneKey])
}

export function replyPane(chat: BotReplyTurn): string {
  return chat.replyHistory?.paneKey ?? chat.turnDone?.paneKey ?? chat.chatId
}

// The retained IDs are the tail of a cumulative sequence, independent of the journal cursor.
export function observedBotReply(chat: BotReplyTurn, turnId: string): BotReplyReceipt | undefined {
  const history = chat.replyHistory
  if (!history) {
    return undefined
  }
  // Reading a quiet reply reads every reply before it too.
  const quietAt = history.quiet?.find((turn) => turn.id === turnId)?.at
  const index =
    quietAt === undefined
      ? history.turns.findIndex((turn) => turn.id === turnId)
      : history.turns.findLastIndex((turn) => turn.at <= quietAt)
  const at = quietAt ?? history.turns[index]?.at
  return at === undefined
    ? undefined
    : {
        sequence: (history.sequence ?? history.turns.length) - history.turns.length + index + 1,
        at
      }
}

/** Whether a reply nobody asked for landed since this viewer last read the chat. */
export function hasQuietBotActivity(chat: BotReplyTurn, receipt?: BotReplyReceipt): boolean {
  const newest = chat.replyHistory?.quiet?.at(-1)
  return (
    newest !== undefined &&
    newest.at > Math.max(chat.replyHistory?.quietSeenAt ?? 0, receipt?.at ?? 0)
  )
}

/** A chat's own numbers, for this viewer's reads. */
export function botChatUnreadFields(
  chat: BotReplyTurn,
  receipt?: BotReplyReceipt
): { unreadReplies: number; quietActivity: boolean } {
  return {
    unreadReplies: unreadBotChat(chat, receipt),
    quietActivity: hasQuietBotActivity(chat, receipt)
  }
}

// The host retains only the newest IDs. A stored sequence stays exact after its ID
// rolls off the tail. Only a legacy dated completion uses the observed timestamp.
export function unreadBotChat(chat: BotReplyTurn, receipt?: BotReplyReceipt): number {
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
  const read = Math.max(baseline, receipt?.sequence ?? 0, history.seenThrough ?? 0)
  const evicted = sequence - history.turns.length
  const quiet = history.turns.filter((turn, index) => turn.quiet && evicted + index >= read).length
  return Math.max(minimum, sequence - read - quiet)
}
