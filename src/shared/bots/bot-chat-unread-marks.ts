// What each of a bot's chats counts, worked out once on the list itself: the sidebar's rows, its folded
// headings and every total read the same numbers, so none can disagree.
import type { Bot } from '../bot-types'
import { sumUnread, unreadRowMark, type UnreadRowMark } from '../unread/unread-contract'
import type { BotChatInactiveOptions } from './bot-chat-archive'
import type { BotChatTreeChat } from './bot-chat-tree'
import { isBotGroupMemberSession } from './bot-group'
import { botSidebarListedChats } from './bot-sidebar-chat-groups'
import { isBotSingleSession } from './chief-of-staff-policy'

/** Replies the chat's row counts. A host that sends no number says only whether there are any. */
export function botChatUnreadReplies(
  chat: Pick<BotChatTreeChat, 'unreadReplies' | 'unread' | 'unseen'>
): number {
  return chat.unreadReplies ?? Number(chat.unread || chat.unseen === true)
}

export function botChatUnreadMark(chat: BotChatTreeChat): UnreadRowMark {
  return { count: botChatUnreadReplies(chat), dot: chat.quietActivity === true }
}

const NO_SESSIONS: ReadonlySet<string> = new Set()

/** The chats with their final numbers; one that has nothing keeps its object. */
export function withBotChatUnreadMarks(
  chats: BotChatTreeChat[],
  {
    muted = false,
    sharedSessions = NO_SESSIONS,
    unheard = {}
  }: {
    muted?: boolean
    /** Sessions replying in a shared conversation, which its own row already counts. */
    sharedSessions?: ReadonlySet<string>
    /** Unread Listening tips by chat session. */
    unheard?: Readonly<Record<string, number>>
  }
): BotChatTreeChat[] {
  let changed = false
  const next = chats.map((chat) => {
    const sessions = [...new Set([chat.chatId, chat.liveSessionId ?? chat.chatId])]
    const elsewhere =
      isBotGroupMemberSession(chat.chatId) || sessions.some((id) => sharedSessions.has(id))
    const mark = unreadRowMark({
      unread:
        botChatUnreadReplies(chat) + sessions.reduce((sum, id) => sum + (unheard[id] ?? 0), 0),
      quiet: chat.quietActivity,
      muted,
      listed: !elsewhere
    })
    if (mark.count === botChatUnreadReplies(chat) && mark.dot === (chat.quietActivity === true)) {
      return chat
    }
    changed = true
    return { ...chat, unreadReplies: mark.count, quietActivity: mark.dot }
  })
  return changed ? next : chats
}

/** The marked chats the bot's row leads to, so nothing counts without a row to open. A finished
 *  automation run, an archived or closed chat has none, a single-session bot has only its Home, and a
 *  bot whose host can't be reached lists no chats. */
export function botUnreadListedChats({
  bot,
  chats,
  pinnedChatIds,
  inactive,
  offline = false
}: {
  bot: Pick<Bot, 'chiefOfStaff'>
  chats: readonly BotChatTreeChat[]
  pinnedChatIds?: ReadonlySet<string>
  inactive?: BotChatInactiveOptions
  offline?: boolean
}): BotChatTreeChat[] {
  if (offline) {
    return []
  }
  const listed = botSidebarListedChats(chats, pinnedChatIds, true, 'desktop', inactive)
  return isBotSingleSession(bot)
    ? listed.filter((chat) => chat.origin === 'home' && chat.formerHomeAt === undefined)
    : listed
}

/** A heading's or bot row's own mark: the exact sum of the rows under it, else their dot. */
export function botChatsUnreadMark(chats: readonly BotChatTreeChat[]): UnreadRowMark {
  const count = sumUnread(chats.map(botChatUnreadMark))
  return { count, dot: count === 0 && chats.some((chat) => chat.quietActivity === true) }
}
