// A person's Home Chat over its life: opened as it is, whatever agent it runs now, so a Home switched
// in place keeps its address, history, workers and mail. Only a gone Home, or New Home Chat, makes a
// new one that takes over its queued messages and its Home name.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { botHome, botHomeOpenable, type BotHomeOf } from '../../shared/bots/bot-home-of'
import { carryQueuedMessages } from './bot-chat-queued-carry'
import type { BotChatDependencies, BotChatHost } from './bot-chat-session'
import { nameNewHome } from './bot-home-chat-name'
import { isInternalBotSessionId } from '../../shared/bots/bot-internal-session'

export function botHomeLifecycle(
  deps: Pick<
    BotChatDependencies,
    'bots' | 'createChat' | 'closeChat' | 'dropUnreadMail' | 'switchHome'
  >
) {
  const publicHome = (bot: Bot, of: BotHomeOf) => {
    const id = botHome(bot, of)
    return id && !isInternalBotSessionId(id) ? id : null
  }

  /** Retired first, so a failure leaves the agent pointing at its old Home for the retry. */
  const replace = async (host: BotChatHost, bot: Bot, of: BotHomeOf): Promise<string> => {
    // A removed or declined teammate never gets a chat made for them.
    if (!botHomeOpenable(bot, of)) {
      throw new Error('bot_not_shared')
    }
    const replaced = publicHome(bot, of)
    const knownHome = replaced && host.deps.store.getConversation(replaced) ? replaced : undefined
    if (knownHome) {
      const closed = await deps.closeChat(knownHome)
      if (!closed.stopped) {
        throw new Error(`bot_chat_close_failed: ${closed.reason ?? 'unknown'}`)
      }
    }
    const sessionId = randomUUID()
    await deps.createChat(bot, sessionId, of)
    // Saved before anything else can fail, so the agent never loses a Home it made.
    const saved = await deps.bots.setHome(bot.id, of, sessionId, knownHome)
    await carryQueuedMessages(host, replaced, sessionId)
    await deps.dropUnreadMail(bot, replaced)
    await nameNewHome(host, saved, of, sessionId, replaced)
    return sessionId
  }

  /** The owner's Home moves to the bot's default once, when its owner chose Switch Home Chat. */
  const settleOwedSwitch = async (
    host: BotChatHost,
    bot: Bot,
    sessionId: string | null
  ): Promise<void> => {
    if (bot.homeSwitchOwed && deps.switchHome) {
      await deps.switchHome(host, bot, sessionId)
    }
  }

  /** The current Home, or a new one when it is gone. Its agent is the chat's own fact, apart from
   *  the bot's default for new chats. */
  const open = async (
    host: BotChatHost,
    bot: Bot,
    of: BotHomeOf,
    beforeOpen?: (sessionId: string | undefined) => void
  ): Promise<string> => {
    const home = publicHome(bot, of)
    const record = home ? host.deps.store.getConversation(home) : null
    beforeOpen?.(record?.sessionId)
    if (!record) {
      return replace(host, bot, of)
    }
    if (of === 'owner' && bot.homeSwitchOwed) {
      await settleOwedSwitch(host, bot, record.sessionId)
    }
    return record.sessionId
  }

  /** Settles an owed Home move without making a Home: none yet starts on the default anyway. */
  const settle = (host: BotChatHost, bot: Bot): Promise<void> => {
    const home = publicHome(bot, 'owner')
    return settleOwedSwitch(host, bot, home && host.deps.store.getConversation(home) ? home : null)
  }

  return { replace, open, settle }
}
