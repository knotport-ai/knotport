// `bots.chats.sidebar`: a bot's chats sorted as the desktop sidebar and History show them, so a phone
// draws the same lists without the rules.
import type { BotChatTreeChat } from './bot-chat-tree'
import type { ChatTopics } from './bot-chat-topics'

/** A chat as `bots.chatTree` has it, workers and items included. */
export type BotChatSidebarRow = BotChatTreeChat & {
  /** The host owner's pin; always false for a teammate, whose pins stay on their own computer. */
  pinned: boolean
  /** Replies this viewer has not read, whether or not the bot is muted. */
  unreadReplies: number
  /** Something moved that nobody asked for; drawn as a grey dot while `unreadReplies` is 0. */
  quietActivity: boolean
}

export type BotChatSidebarGroup = {
  /** Null: the chats in no group, the only entry in the time view. Left out when it has none. */
  id: string | null
  name: string | null
  collapsed: boolean
  chats: BotChatSidebarRow[]
}

export type BotChatSidebarHistoryReason = 'archived' | 'inactive' | 'ended' | 'formerHome'

export type BotChatSidebarHistoryRow = BotChatSidebarRow & {
  reason: BotChatSidebarHistoryReason
  /** When it was archived, replaced or ended, or last active; History lists newest first. */
  at: number
  /** The archived group it lists under. */
  groupName?: string
}

export type BotChatSidebar = {
  viewMode: ChatTopics['viewMode']
  home: BotChatSidebarRow | null
  groups: BotChatSidebarGroup[]
  /** Listed chats that take no group: outside threads, automation runs, other people's Homes and,
   *  last, negotiations. */
  others: BotChatSidebarRow[]
  history: BotChatSidebarHistoryRow[]
  /** The viewer muted this bot: its rows count nothing and show the quiet dot. */
  muted: boolean
  /** What the bot adds to every total: the `unreadReplies` of home, groups, others and the former Homes
   *  in `history`, or 0 while muted. */
  unreadReplies: number
  /** The bot's own row draws the quiet dot. */
  quietActivity: boolean
  /** The chat groups' revision, which their writes bump. */
  revision: number
}
