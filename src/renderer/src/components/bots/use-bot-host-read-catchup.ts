import { useEffect } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { sharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  botReplyReceiptKey,
  replyPane,
  type BotReplyReceipts
} from '../../../../shared/bots/bot-unread-replies'

/** The most the host takes at once. */
const REPLIES_PER_CALL = 100

/** Told once each, however many surfaces read the bot. */
const told = new Set<string>()

/** The newest retained reply read here that the host still counts. */
function untoldReply(
  { replyHistory: history }: BotChatTreeChat,
  readThrough: number
): string | undefined {
  if (!history) {
    return undefined
  }
  const sequence = history.sequence ?? history.turns.length
  const evicted = sequence - history.turns.length
  const read = Math.min(readThrough, sequence)
  return read > Math.max(history.seenThrough ?? 0, history.baseline ?? 0)
    ? history.turns[read - evicted - 1]?.id
    : undefined
}

/** Replies read on this desktop before the host kept reads, so the phone and its badge drop them too. */
export function useBotHostReadCatchup(
  bot: Bot | null,
  chats: readonly BotChatTreeChat[] | undefined,
  receipts: BotReplyReceipts
): void {
  const hostId = bot?.hostId
  useEffect(() => {
    // A teammate's reads never move the owner's.
    if (!hostId || sharedBotHostOf(hostId)) {
      return
    }
    const replies = (chats ?? []).flatMap((chat) => {
      const receipt = receipts[botReplyReceiptKey(hostId, replyPane(chat))]
      const turnId = receipt && untoldReply(chat, receipt.sequence)
      const sessionId = chat.liveSessionId ?? chat.chatId
      const key = JSON.stringify([hostId, sessionId, turnId])
      if (!turnId || told.has(key)) {
        return []
      }
      told.add(key)
      return [{ sessionId, turnId }]
    })
    for (let start = 0; start < replies.length; start += REPLIES_PER_CALL) {
      void callBotRpc({ hostId }, 'bots.chats.seen', {
        sessionIds: [],
        replies: replies.slice(start, start + REPLIES_PER_CALL)
      }).catch(() => undefined)
    }
  }, [chats, hostId, receipts])
}
