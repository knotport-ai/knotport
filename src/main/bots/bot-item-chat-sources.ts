import type { Bot } from '../../shared/bot-types'
import { sanitizeChatDisplayTitle } from '../../shared/agent-status/presentation/internal-turn-xml'
import type { BotItem } from '../../shared/bots/bot-items'
import type { BotItemRecord, BotItemSource } from './bot-items-schema'
import type { BotItemsHostDeps } from './bot-items-host-deps'

function isHomeChat(
  bot: Pick<Bot, 'chatSessionId'> | undefined,
  chatId: string,
  root: (id: string) => string
): boolean {
  const home = bot?.chatSessionId
  return home ? root(home) === chatId : false
}

export abstract class BotItemChatSources {
  constructor(protected readonly deps: BotItemsHostDeps) {}
  /** Where a chat came from: the bot's Home Chat, a connector thread, an automation run, a side chat. */
  chatSource(
    bot: Pick<Bot, 'chatSessionId'>,
    chatId: string,
    root: (id: string) => string,
    title: string | null
  ): BotItemSource {
    if (isHomeChat(bot, chatId, root)) {
      return { kind: 'home', title: 'Home Chat' }
    }
    const thread = this.deps.threadChats().find((entry) => root(entry.sessionId) === chatId)
    if (thread) {
      return { kind: 'thread', title: thread.title || title }
    }
    if (this.deps.automationRunChats().some((sessionId) => root(sessionId) === chatId)) {
      return { kind: 'automation', title }
    }
    return { kind: 'chat', title }
  }

  chatRootOf(sessionId: string): string {
    return this.deps.chatRoot(sessionId)
  }

  chatTitleOf(chatId: string): string | null {
    return sanitizeChatDisplayTitle(this.deps.chatTitle(chatId))
  }

  /** The chat that owns an item, as the item view shows it. */
  owningChat(
    { chatId: id, ownerBotId, source }: Pick<BotItemRecord, 'chatId' | 'ownerBotId' | 'source'>,
    startedIn?: string
  ): BotItem['chat'] {
    const gone = this.deps.chatExists(id) ? {} : { gone: true as const }
    const { kind, title } = this.currentSource(ownerBotId, id, source)
    const cleanChatTitle = sanitizeChatDisplayTitle(this.deps.chatTitle(id))
    const cleanSourceTitle = sanitizeChatDisplayTitle(title)
    const fallbackTitle = startedIn?.startsWith('dm:')
      ? 'Direct message'
      : startedIn?.startsWith('group:')
        ? 'Group chat'
        : null
    return {
      id,
      kind,
      title: cleanChatTitle ?? cleanSourceTitle ?? fallbackTitle,
      ...(startedIn ? { startedIn } : {}),
      ...gone
    }
  }

  /** `bot new-chat` leaves items made in the old Home Chat recording `home`; that chat is a plain
   *  chat now, so it goes by its own title, not "Home Chat". */
  private currentSource(ownerBotId: string, chatId: string, source: BotItemSource): BotItemSource {
    if (source.kind !== 'home') {
      return source
    }
    const owner = this.deps.bots().find((bot) => bot.id === ownerBotId)
    return isHomeChat(owner, chatId, this.deps.chatRoot) ? source : { kind: 'chat', title: null }
  }
}
