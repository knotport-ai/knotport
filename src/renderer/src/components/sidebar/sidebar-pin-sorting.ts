import { isPinnedKey, partitionPinnedFirst } from '../../../../shared/sidebar-pins'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botSidebarEntryKey } from '../bots/bot-sidebar-entry-keys'
import { sortContacts, type ContactView } from '../people/people-view-model'

export function isBotPinned(
  pinnedBotIds: readonly string[],
  bot: Pick<Bot, 'hostId' | 'id'>
): boolean {
  if (pinnedBotIds.length === 0) {
    return false
  }
  const pinnedSet = new Set(pinnedBotIds)
  return isPinnedKey(pinnedSet, botSidebarEntryKey(bot), [bot.id])
}

export function isBotChatPinned(
  pinnedBotChatIds: readonly string[],
  chat: Pick<BotChatTreeChat, 'chatId' | 'origin' | 'liveSessionId'>
): boolean {
  if (chat.origin === 'home' || pinnedBotChatIds.length === 0) {
    return false
  }
  const pinnedSet = new Set(pinnedBotChatIds)
  return isPinnedKey(pinnedSet, chat.chatId, [chat.liveSessionId])
}

export function isContactPinned(pinnedContactIds: readonly string[], contactId: string): boolean {
  return pinnedContactIds.includes(contactId)
}

export function isGroupPinned(
  pinnedGroupIds: readonly string[],
  groupId: string,
  aliasId?: string | null
): boolean {
  if (pinnedGroupIds.length === 0) {
    return false
  }
  const pinnedSet = new Set(pinnedGroupIds)
  return isPinnedKey(pinnedSet, groupId, [aliasId])
}

export function isLegacyBotGroupPinned(
  pinnedGroupIds: readonly string[],
  group: Pick<BotGroup, 'hostId' | 'id'>
): boolean {
  return isGroupPinned(pinnedGroupIds, botSidebarEntryKey(group), group.id)
}

/** Sorts pinned items ahead of unpinned items while preserving existing order within each group. */
export function sortPinnedFirst<T>(
  items: readonly T[],
  getIds: (item: T) => string | readonly (string | null | undefined)[],
  pinnedIds: readonly string[]
): T[] {
  if (pinnedIds.length === 0 || items.length <= 1) {
    return [...items]
  }
  const pinnedSet = new Set(pinnedIds)
  return partitionPinnedFirst(items, (item) => {
    const ids = getIds(item)
    if (typeof ids === 'string') {
      return isPinnedKey(pinnedSet, ids)
    }
    const [primary = '', ...aliases] = ids
    return isPinnedKey(pinnedSet, primary ?? '', aliases)
  })
}

/** Orders bot chats with Home first, then pinned non-Home chats, then remaining chats in activity order. */
export function sortBotChatsWithPins<
  T extends Pick<BotChatTreeChat, 'chatId' | 'origin' | 'liveSessionId'>
>(chats: readonly T[], pinnedBotChatIds: readonly string[]): T[] {
  const home = chats.filter((chat) => chat.origin === 'home')
  const nonHome = chats.filter((chat) => chat.origin !== 'home')
  if (pinnedBotChatIds.length === 0 || nonHome.length <= 1) {
    return [...home, ...nonHome]
  }
  const pinnedSet = new Set(pinnedBotChatIds)
  return [
    ...home,
    ...partitionPinnedFirst(nonHome, (chat) =>
      isPinnedKey(pinnedSet, chat.chatId, [chat.liveSessionId])
    )
  ]
}

/** Sorts People contacts with pinned contacts first, alphabetically by display name within each group. */
export function sortContactsWithPins(
  contacts: readonly ContactView[],
  locale: string,
  pinnedContactIds: readonly string[]
): readonly ContactView[] {
  const sorted = sortContacts(contacts, locale)
  if (pinnedContactIds.length === 0 || sorted.length <= 1) {
    return sorted
  }
  return sortPinnedFirst(sorted, (contact) => contact.id, pinnedContactIds)
}
