// An archived chat group: kept out of the sidebar, its chats under History › Archived, until the owner
// restores it or one of its chats comes back to the sidebar. The archive itself is stored on the group
// (`archivedAt`); whether it still hides is derived on every read, as a chat's own archive is, so a
// chat that returns (new activity, an open, a pin, a restore) brings its group back without a write.
import { botChatArchivable, botChatHeldInSidebar } from './bot-chat-archive'
import { chatIsGoing, isOrdinaryBotChat, type BotChatTreeChat } from './bot-chat-tree'
import type { ChatTopic, ChatTopics } from './bot-chat-topics'

type Topics = Pick<ChatTopics, 'groups' | 'assignments'>

export type BotChatGroupArchiveView = {
  /** Groups archived and still out of the sidebar. */
  archived: ReadonlySet<string>
  /** Groups stored as archived that one of their chats brought back to the sidebar. */
  revived: ReadonlySet<string>
}

const NO_GROUPS: ReadonlySet<string> = new Set()

/** Which archived groups still hide, given the chats the sidebar lists: a listed chat of an archived
 *  group brings it back, unless the archive itself left that chat in the sidebar (`archiveKept`). */
export function botChatGroupArchiveView(
  topics: Topics,
  listedChatIds: Iterable<string>
): BotChatGroupArchiveView {
  const stored = new Map<string, ChatTopic>()
  for (const group of topics.groups) {
    if (group.archivedAt !== undefined) {
      stored.set(group.id, group)
    }
  }
  if (stored.size === 0) {
    return { archived: NO_GROUPS, revived: NO_GROUPS }
  }
  const revived = new Set<string>()
  for (const chatId of listedChatIds) {
    const groupId = topics.assignments[chatId]?.groupId
    const group = groupId ? stored.get(groupId) : undefined
    if (group && !group.archiveKept?.includes(chatId)) {
      revived.add(group.id)
    }
  }
  const archived = new Set<string>()
  for (const id of stored.keys()) {
    if (!revived.has(id)) {
      archived.add(id)
    }
  }
  return { archived, revived }
}

/** Where each chat lists in the topic view: its group, or Ungrouped (null) when it has none, its
 *  group is gone, or its group is archived (a pinned or busy chat the archive left in the sidebar). */
export function botChatGroupPlacer(
  topics: Topics,
  archived: ReadonlySet<string>
): (chatId: string) => string | null {
  const known = new Set(topics.groups.map((group) => group.id))
  return (chatId) => {
    const groupId = topics.assignments[chatId]?.groupId ?? null
    return groupId !== null && known.has(groupId) && !archived.has(groupId) ? groupId : null
  }
}

/** The groups a chat may be moved into: an archived group takes no chats. */
export function activeBotChatGroups(groups: readonly ChatTopic[]): ChatTopic[] {
  return groups.filter((group) => group.archivedAt === undefined)
}

/** Whether Archive group takes this chat into History › Archived: an ordinary chat, not archived yet,
 *  unpinned and idle. Home, pinned and running chats stay in the sidebar. */
export function botChatEligibleForGroupArchive(chat: BotChatTreeChat, pinned: boolean): boolean {
  return (
    botChatArchivable(chat) &&
    !pinned &&
    chat.archivedAt === undefined &&
    !chatIsGoing(chat) &&
    chat.running.length === 0
  )
}

export type BotChatGroupArchivePlan = {
  /** The chats to archive with the group. */
  chatIds: string[]
  /** The group's chats that stay in the sidebar: pinned, busy or waiting on the owner. */
  keep: string[]
}

/** What Archive group sends for one sidebar group (`groupId` null: Ungrouped): every chat of the group,
 *  listed or already moved to History for inactivity, that can be archived, and the listed ones that
 *  stay in the sidebar anyway. */
export function botChatGroupArchivePlan(input: {
  groupId: string | null
  topics: Topics
  archived: ReadonlySet<string>
  chats: readonly BotChatTreeChat[]
  listed: ReadonlySet<string>
  pinned: (chat: BotChatTreeChat) => boolean
}): BotChatGroupArchivePlan {
  const place = botChatGroupPlacer(input.topics, input.archived)
  const chatIds: string[] = []
  const keep: string[] = []
  for (const chat of input.chats) {
    if (!isOrdinaryBotChat(chat) || chat.closed || place(chat.chatId) !== input.groupId) {
      continue
    }
    const pinned = input.pinned(chat)
    const eligible = botChatEligibleForGroupArchive(chat, pinned)
    if (eligible) {
      chatIds.push(chat.chatId)
    }
    if (input.listed.has(chat.chatId) && (!eligible || botChatHeldInSidebar(chat, pinned))) {
      keep.push(chat.chatId)
    }
  }
  return { chatIds, keep }
}
