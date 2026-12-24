import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { botChatUnreadReplies } from '../../../../shared/bots/bot-chat-unread-marks'
import type { UnreadChatTarget } from './message-counts'

/** The unread ones of the chats a bot's row leads to (`botUnreadListedChats`), each with its row's number. */
export function botUnreadTargets(
  bot: Bot,
  entryKey: string,
  listed: readonly BotChatTreeChat[]
): UnreadChatTarget[] {
  return listed.flatMap((chat) => {
    const count = botChatUnreadReplies(chat)
    return count > 0
      ? [{ kind: 'bot', key: `bot:${entryKey}:${chat.chatId}`, count, entryKey, bot, chat }]
      : []
  })
}
