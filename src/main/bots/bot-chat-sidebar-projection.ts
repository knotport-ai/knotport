// Sorts a bot's chats for `bots.chats.sidebar`. It only puts together the rules the desktop sidebar and
// History run on (src/shared/bots), in the order they run there; a rule belongs there, not here.
import {
  readBotChatArchives,
  withBotChatArchives,
  type BotChatInactiveOptions
} from '../../shared/bots/bot-chat-archive'
import { BOT_CHAT_INACTIVE_HISTORY_MS } from '../../shared/bots/bot-chat-auto-archive-days'
import {
  botChatGroupArchiveView,
  botChatGroupPlacer
} from '../../shared/bots/bot-chat-group-archive'
import {
  historyArchivedGroups,
  historyChats,
  historyTime
} from '../../shared/bots/bot-chat-history'
import type {
  BotChatSidebar,
  BotChatSidebarGroup,
  BotChatSidebarHistoryReason,
  BotChatSidebarRow
} from '../../shared/bots/bot-chat-sidebar'
import type { ChatTopics } from '../../shared/bots/bot-chat-topics'
import {
  botOwnChatTree,
  orderBotChats,
  type BotChatTreeChat,
  type BotChatTreeRead
} from '../../shared/bots/bot-chat-tree'
import {
  groupBotWorkspacesByChat,
  isOrdinaryBotChat
} from '../../shared/bots/bot-sidebar-chat-groups'
import type { Bot } from '../../shared/bot-types'
import {
  botChatsUnreadMark,
  botUnreadListedChats,
  withBotChatUnreadMarks
} from '../../shared/bots/bot-chat-unread-marks'
import { botChatUnreadFields } from '../../shared/bots/bot-unread-replies'
import { isPinnedKey } from '../../shared/sidebar-pins'

export type BotChatSidebarInput = {
  /** One that keeps to a single session counts only its Home. */
  bot?: Pick<Bot, 'chiefOfStaff'>
  /** Sessions replying in a People or Groups chat, which counts them itself. */
  sharedSessionIds?: ReadonlySet<string>
  tree: BotChatTreeRead
  topics: ChatTopics
  /** The viewer's pinned chats; none when this host doesn't keep them. */
  pinnedChatIds: readonly string[]
  /** The sessions on the viewer's screen. */
  activeSessionIds: readonly string[]
  now: number
}

export function projectBotChatSidebar(input: BotChatSidebarInput): BotChatSidebar {
  const { topics } = input
  const pins = new Set(input.pinnedChatIds)
  const archives = readBotChatArchives(topics)
  const own = withBotChatUnreadMarks(
    botOwnChatTree({ ...input.tree, chats: orderBotChats(input.tree.chats) }).chats.map((chat) => ({
      ...chat,
      ...botChatUnreadFields(chat)
    })),
    { sharedSessions: input.sharedSessionIds }
  )
  const chats = archives ? withBotChatArchives(own, archives, pins) : own
  const inactive: BotChatInactiveOptions = {
    now: input.now,
    inactiveMs: BOT_CHAT_INACTIVE_HISTORY_MS,
    restored: archives?.restored,
    activeSessionIds: new Set(input.activeSessionIds)
  }
  const row = (chat: BotChatTreeChat): BotChatSidebarRow => ({
    ...chat,
    pinned: chat.origin !== 'home' && isPinnedKey(pins, chat.chatId, [chat.liveSessionId]),
    unreadReplies: chat.unreadReplies ?? 0,
    quietActivity: chat.quietActivity === true
  })

  // With no workspaces to place, this is the sidebar's list in its order: Home, pinned, then the rest.
  const listed = groupBotWorkspacesByChat(
    chats,
    [],
    {},
    input.pinnedChatIds,
    false,
    'desktop',
    inactive
  ).map(({ chat }) => chat)
  const home = listed.find((chat) => chat.origin === 'home')
  // The desktop's own total, so the two always say the same.
  const mark = botChatsUnreadMark(
    withBotChatUnreadMarks(
      botUnreadListedChats({ bot: input.bot ?? {}, chats, pinnedChatIds: pins, inactive }),
      { muted: topics.muted }
    )
  )
  const others = listed.filter((chat) => chat !== home && !isOrdinaryBotChat(chat))

  return {
    viewMode: topics.viewMode,
    home: home ? row(home) : null,
    groups: sidebarGroups(listed.filter(isOrdinaryBotChat), topics, row),
    others: [
      ...others.filter((chat) => !chat.negotiation),
      ...others.filter((chat) => chat.negotiation)
    ].map(row),
    history: sidebarHistory(chats, topics, pins, inactive, row),
    muted: topics.muted === true,
    unreadReplies: mark.count,
    quietActivity: mark.dot,
    revision: topics.revision
  }
}

function sidebarGroups(
  chats: readonly BotChatTreeChat[],
  topics: ChatTopics,
  row: (chat: BotChatTreeChat) => BotChatSidebarRow
): BotChatSidebarGroup[] {
  const ungrouped = (rows: BotChatSidebarRow[]): BotChatSidebarGroup[] =>
    rows.length > 0 ? [{ id: null, name: null, collapsed: false, chats: rows }] : []
  if (topics.viewMode !== 'topic') {
    return ungrouped(chats.map(row))
  }
  const { archived } = botChatGroupArchiveView(
    topics,
    chats.map((chat) => chat.chatId)
  )
  const place = botChatGroupPlacer(topics, archived)
  const order = (chat: BotChatTreeChat): number =>
    topics.assignments[chat.chatId]?.order ?? Number.MAX_SAFE_INTEGER
  const members = (groupId: string | null): BotChatSidebarRow[] =>
    chats
      .filter((chat) => place(chat.chatId) === groupId)
      .sort((a, b) => order(a) - order(b))
      .map(row)
  return [
    ...topics.groups
      .filter((group) => !archived.has(group.id))
      .map(({ id, name, collapsed }) => ({ id, name, collapsed, chats: members(id) })),
    ...ungrouped(members(null))
  ]
}

function sidebarHistory(
  chats: BotChatTreeChat[],
  topics: ChatTopics,
  pins: ReadonlySet<string>,
  inactive: BotChatInactiveOptions,
  row: (chat: BotChatTreeChat) => BotChatSidebarRow
): BotChatSidebar['history'] {
  const records = historyChats(chats, 'all', { pinnedChatIds: pins, inactive })
  const groupNames = new Map(
    historyArchivedGroups(chats, topics, records, pins, inactive).flatMap(({ group, hits }) =>
      hits.map(({ chat }) => [chat.chatId, group.name] as const)
    )
  )
  return records.map((chat) => {
    const groupName = groupNames.get(chat.chatId)
    return {
      ...row(chat),
      reason: historyReason(chat),
      at: historyTime(chat),
      ...(groupName === undefined ? {} : { groupName })
    }
  })
}

/** The History section the desktop lists it in. */
function historyReason(chat: BotChatTreeChat): BotChatSidebarHistoryReason {
  if (chat.formerHomeAt !== undefined) {
    return 'formerHome'
  }
  if (chat.archivedAt !== undefined) {
    return 'archived'
  }
  return chat.closed ? 'ended' : 'inactive'
}
