import { useMemo, useSyncExternalStore } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { readBotGroupsOnHost, subscribeToBotGroupChanges } from '@/lib/bot-group-catalog-snapshot'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { getChatClientStore } from '../../people/chat-client-store'
import { usePeople } from '../../people/use-people'
import {
  botItemChatTarget,
  resolveBotItemChatTitle,
  type BotItemChatTarget
} from './bot-item-chat-target'

/** Resolves an item's clickable Chat target and sanitized display label against live People/Group state. */
export function useBotItemChatTarget(
  bot: Pick<Bot, 'chatSessionId' | 'hostId'>,
  item: Pick<BotItem, 'chat'>,
  events: readonly BotItemEvent[]
): { chat: BotItemChatTarget; chatTitle: string } {
  const t = useTranslate()
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const { snapshot: peopleSnapshot } = usePeople()
  const legacyBotGroups = useSyncExternalStore(subscribeToBotGroupChanges, () =>
    readBotGroupsOnHost(bot.hostId)
  )
  const madeEventStartedIn = useMemo(() => {
    const made = events.find((event) => event.kind === 'made')
    return typeof made?.data.startedIn === 'string' && made.data.startedIn.trim()
      ? made.data.startedIn.trim()
      : null
  }, [events])
  const startedIn = item.chat.startedIn ?? madeEventStartedIn
  const chat = botItemChatTarget(bot, item, {
    startedIn,
    chatSnapshot,
    peopleSnapshot,
    legacyBotGroups
  })
  const chatTitle = resolveBotItemChatTitle(item, chat, t, startedIn)
  return { chat, chatTitle }
}
