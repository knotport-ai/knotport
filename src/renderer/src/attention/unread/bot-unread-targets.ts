import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { botSidebarListedChats } from '../../../../shared/bots/bot-sidebar-chat-groups'
import {
  botReplyReceiptKey,
  countBotReplies,
  replyPane,
  type BotReplyReceipts
} from '../../../../shared/bots/bot-unread-replies'
import { isBotSingleSession } from '../../../../shared/bots/chief-of-staff-policy'
import type { UnreadChatTarget } from './message-counts'

const NO_SESSIONS: ReadonlySet<string> = new Set()

/**
 * The bot's unread chats that its sidebar row lists, so nothing counts without a row to open. A finished
 * automation run, a closed chat or a replayed /clear successor has no row, a single-session bot has only
 * its Home, and a bot whose host can't be reached lists and opens no chats.
 */
export function botUnreadTargets({
  bot,
  entryKey,
  chats,
  receipts = {},
  pinnedChatIds,
  offline = false,
  sharedSessions = NO_SESSIONS,
  unheard = {}
}: {
  bot: Bot
  entryKey: string
  chats: readonly BotChatTreeChat[]
  receipts?: BotReplyReceipts
  pinnedChatIds?: ReadonlySet<string>
  offline?: boolean
  /** Sessions replying in a shared conversation, which its own cursor already counts. */
  sharedSessions?: ReadonlySet<string>
  /** Unread Listening tips by chat session. */
  unheard?: Readonly<Record<string, number>>
}): UnreadChatTarget[] {
  if (offline) {
    return []
  }
  const single = isBotSingleSession(bot)
  const byPane = new Map<string, UnreadChatTarget>()
  for (const chat of botSidebarListedChats(chats, pinnedChatIds, true)) {
    const sessions = [...new Set([chat.chatId, chat.liveSessionId ?? chat.chatId])]
    if (
      (single && (chat.origin !== 'home' || chat.formerHomeAt !== undefined)) ||
      (bot.hostId === 'local' && sessions.some((id) => sharedSessions.has(id)))
    ) {
      continue
    }
    const pane = botReplyReceiptKey(bot.hostId, replyPane(chat))
    const count =
      countBotReplies(bot.hostId, [chat], receipts) +
      sessions.reduce((sum, id) => sum + (unheard[id] ?? 0), 0)
    if (count > (byPane.get(pane)?.count ?? 0)) {
      const key = `bot:${entryKey}:${chat.chatId}`
      byPane.set(pane, { kind: 'bot', key, count, entryKey, bot, chat })
    }
  }
  return [...byPane.values()]
}
