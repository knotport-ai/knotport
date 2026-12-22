// What a bot's History lists, the same in the desktop panel and in `bots.chats.sidebar`.
import { isPinnedKey } from '../sidebar-pins'
import { isBotChatInactiveForHistory, type BotChatInactiveOptions } from './bot-chat-archive'
import { botChatGroupArchiveView } from './bot-chat-group-archive'
import type { ChatTopic, ChatTopics } from './bot-chat-topics'
import type { BotChatTreeChat } from './bot-chat-tree'
import { botSidebarListedChats, isOrdinaryBotChat } from './bot-sidebar-chat-groups'

export type BotHistoryArchivedGroup = { group: ChatTopic; hits: { chat: BotChatTreeChat }[] }

export type HistoryChatsOptions = {
  pinnedChatIds?: ReadonlySet<string>
  inactive?: BotChatInactiveOptions
}

/** History's chats: replaced Home Chats and archived side chats under Archived, ended chats under
 *  Ended, and unpinned chats inactive for >= 3 days alongside them under All history; newest first. */
export function historyChats(
  chats: BotChatTreeChat[],
  filter: 'all' | 'archive' | 'ended',
  options?: HistoryChatsOptions
) {
  const pins = options?.pinnedChatIds
  const inactive = options?.inactive
  return chats
    .filter((chat) => {
      if (chat.formerHomeAt !== undefined || chat.archivedAt !== undefined) {
        return filter !== 'ended'
      }
      if (chat.closed) {
        return filter !== 'archive'
      }
      if (filter !== 'all' || !inactive) {
        return false
      }
      const pinned = pins !== undefined && isPinnedKey(pins, chat.chatId, [chat.liveSessionId])
      return isBotChatInactiveForHistory(chat, pinned, inactive)
    })
    .sort((a, b) => historyTime(b) - historyTime(a))
}

/** When a chat went to History, which orders it there. */
export function historyTime(chat: BotChatTreeChat): number {
  return chat.formerHomeAt ?? chat.archivedAt ?? chat.closedAt ?? chat.lastActiveAt
}

/** History's archived groups, newest first, each with the chats of it this tab lists (archived or
 *  inactive, never ended). A group a chat brought back to the sidebar is not archived any more. */
export function historyArchivedGroups(
  chats: readonly BotChatTreeChat[],
  topics: ChatTopics,
  records: readonly BotChatTreeChat[],
  pinnedChatIds: ReadonlySet<string> | undefined,
  inactive: BotChatInactiveOptions | undefined
): BotHistoryArchivedGroup[] {
  if (!topics.groups.some((group) => group.archivedAt !== undefined)) {
    return []
  }
  const listed = botSidebarListedChats(chats, pinnedChatIds, false, 'desktop', inactive).flatMap(
    (chat) => (isOrdinaryBotChat(chat) ? [chat.chatId] : [])
  )
  const { archived } = botChatGroupArchiveView(topics, listed)
  const byGroup = new Map<string, { chat: BotChatTreeChat }[]>()
  for (const chat of records) {
    const groupId = topics.assignments[chat.chatId]?.groupId
    if (groupId && archived.has(groupId) && isOrdinaryBotChat(chat) && !chat.closed) {
      byGroup.set(groupId, [...(byGroup.get(groupId) ?? []), { chat }])
    }
  }
  return topics.groups
    .filter((group) => archived.has(group.id))
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
    .map((group) => ({ group, hits: byGroup.get(group.id) ?? [] }))
}
