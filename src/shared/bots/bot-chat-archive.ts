// Archived side chats: kept in History › Archived instead of the sidebar until something happens in
// them. The archive is the viewer's own (stored with their chat groups on the bot's host); whether a
// chat shows as archived is derived on every read, so new activity brings it back without a write.
import { isPinnedKey } from '../sidebar-pins'
import { chatIsGoing, type BotChatTreeChat } from './bot-chat-tree'
import { isOrdinaryBotChat } from './bot-sidebar-chat-groups'
import {
  BOT_CHAT_AUTO_ARCHIVE_BATCH,
  BOT_CHAT_AUTO_ARCHIVE_MIN_IDLE_MS
} from './bot-chat-auto-archive-days'

/** One archived chat, by its /clear root. `activeAt` is the chat's last activity when it was archived:
 *  any later activity unarchives it. */
export type BotChatArchive = { at: number; activeAt: number; by: 'auto' | 'manual' }

export type BotChatArchives = {
  archived: Readonly<Record<string, BotChatArchive>>
  /** When each chat was last restored from History, so a restored chat gets a full idle period again. */
  restored: Readonly<Record<string, number>>
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Restores kept this long, past the longest idle choice, then forgotten. */
export const BOT_CHAT_RESTORE_KEEP_MS = 90 * DAY_MS

/** Archives kept at most, oldest dropped first: a dropped one only shows in the sidebar again. */
export const BOT_CHAT_ARCHIVES_MAX = 5000

/** Only the owner's ordinary side chats archive: Home, a former Home, a teammate's Home, an outside
 *  thread, a run, a room and a negotiation each have their own place. */
export function botChatArchivable(chat: BotChatTreeChat): boolean {
  return isOrdinaryBotChat(chat) && !chat.closed
}

/** What keeps a chat in the sidebar whatever its archive says: a pin, anything running, replying or
 *  waiting on the owner, an unread reply, an open item or a request. */
export function botChatHeldInSidebar(chat: BotChatTreeChat, pinned: boolean): boolean {
  return (
    pinned ||
    chatIsGoing(chat) ||
    chat.running.length > 0 ||
    chat.unread ||
    chat.unseen === true ||
    (chat.tasks?.length ?? 0) > 0 ||
    (chat.requests?.length ?? 0) > 0 ||
    chat.negotiation !== undefined
  )
}

/** When the archive hid this chat, or undefined while it shows in the sidebar: activity after the
 *  archive, or anything holding it, brings it back. */
export function botChatArchivedAt(
  chat: BotChatTreeChat,
  archive: BotChatArchive | undefined,
  pinned: boolean
): number | undefined {
  if (
    !archive ||
    !botChatArchivable(chat) ||
    chat.lastActiveAt > archive.activeAt ||
    botChatHeldInSidebar(chat, pinned)
  ) {
    return undefined
  }
  return archive.at
}

function pinnedChat(pins: ReadonlySet<string>, chat: BotChatTreeChat): boolean {
  return chat.origin !== 'home' && isPinnedKey(pins, chat.chatId, [chat.liveSessionId])
}

/** The chats with `archivedAt` as this viewer's archive has it; an unchanged chat keeps its object. */
export function withBotChatArchives(
  chats: BotChatTreeChat[],
  archives: BotChatArchives,
  pins: ReadonlySet<string>
): BotChatTreeChat[] {
  let changed = false
  const next = chats.map((chat) => {
    const archivedAt = botChatArchivedAt(
      chat,
      archives.archived[chat.chatId],
      pinnedChat(pins, chat)
    )
    if (archivedAt === chat.archivedAt) {
      return chat
    }
    changed = true
    const annotated = { ...chat, archivedAt }
    if (archivedAt === undefined) {
      delete annotated.archivedAt
    }
    return annotated
  })
  return changed ? next : chats
}

export type BotChatAutoArchiveInput = {
  chats: readonly BotChatTreeChat[]
  archives: BotChatArchives
  pins: ReadonlySet<string>
  /** Session ids with a tab open in this window, the front tab's included. */
  openSessionIds: ReadonlySet<string>
  /** Session ids something else in this window still waits on (a listening delegation). */
  heldSessionIds: ReadonlySet<string>
  now: number
  idleMs: number
}

/** The chats an automatic pass may archive, oldest first, at most a batch: an ordinary side chat with
 *  no tab open anywhere the viewer can tell, nothing holding it, and no activity (or restore) within
 *  the idle period. Its last activity goes with it, so its host refuses one that changed since. */
export function botChatAutoArchiveCandidates(
  input: BotChatAutoArchiveInput
): { chatId: string; activeAt: number }[] {
  const { archives, pins, openSessionIds, heldSessionIds, now, idleMs } = input
  if (!(idleMs >= BOT_CHAT_AUTO_ARCHIVE_MIN_IDLE_MS) || !Number.isFinite(now)) {
    return []
  }
  const cutoff = now - idleMs
  return input.chats
    .filter((chat) => {
      const ids = chat.liveSessionId ? [chat.chatId, chat.liveSessionId] : [chat.chatId]
      const restoredAt = archives.restored[chat.chatId] ?? 0
      return (
        botChatArchivable(chat) &&
        // Already archived and still hidden: nothing to do.
        botChatArchivedAt(chat, archives.archived[chat.chatId], pinnedChat(pins, chat)) ===
          undefined &&
        // A host that can't say whether a tab is open proves nothing.
        chat.tab === false &&
        !ids.some((id) => openSessionIds.has(id) || heldSessionIds.has(id)) &&
        !botChatHeldInSidebar(chat, pinnedChat(pins, chat)) &&
        Number.isFinite(chat.lastActiveAt) &&
        chat.lastActiveAt > 0 &&
        chat.lastActiveAt <= cutoff &&
        restoredAt <= cutoff
      )
    })
    .sort((a, b) => a.lastActiveAt - b.lastActiveAt)
    .slice(0, BOT_CHAT_AUTO_ARCHIVE_BATCH)
    .map((chat) => ({ chatId: chat.chatId, activeAt: chat.lastActiveAt }))
}

function finiteTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function record(value: unknown): object | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

/** A host's archive as read, any malformed entry dropped; null when the host keeps none (an older one). */
export function readBotChatArchives(value: unknown): BotChatArchives | null {
  const read = record(value)
  const archived = read && record(Reflect.get(read, 'archived'))
  if (!read || !archived) {
    return null
  }
  const entries: Record<string, BotChatArchive> = {}
  for (const [chatId, entry] of Object.entries(archived)) {
    const fields = record(entry)
    const at: unknown = fields && Reflect.get(fields, 'at')
    const activeAt: unknown = fields && Reflect.get(fields, 'activeAt')
    const by: unknown = fields && Reflect.get(fields, 'by')
    if (finiteTime(at) && finiteTime(activeAt) && (by === 'auto' || by === 'manual')) {
      entries[chatId] = { at, activeAt, by }
    }
  }
  const restores: Record<string, number> = {}
  for (const [chatId, at] of Object.entries(record(Reflect.get(read, 'restored')) ?? {})) {
    if (finiteTime(at)) {
      restores[chatId] = at
    }
  }
  return { archived: entries, restored: restores }
}
