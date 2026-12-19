// The viewer's chat archive as stored with their chat groups: one edit at a time, every time on the
// host's own clock. What may be archived was decided before (`bot-chat-archive-host`).
import {
  BOT_CHAT_ARCHIVES_MAX,
  BOT_CHAT_RESTORE_KEEP_MS,
  type BotChatArchive
} from '../../shared/bots/bot-chat-archive'

/** An archive edit, each chat already resolved to its /clear root and checked against its host. */
export type ChatArchiveEdit =
  | { kind: 'archive'; root: string; activeAt: number }
  | { kind: 'unarchive'; root: string }
  | { kind: 'archiveMany'; chats: readonly { root: string; activeAt: number }[] }
  | { kind: 'unarchiveMany'; roots: readonly string[] }
  | {
      kind: 'auto'
      idleMs: number
      chats: readonly { root: string; activeAt: number }[]
      /** Each chat the host listed: its last activity, or null when it no longer archives (closed,
       *  no longer a side chat). An archive behind either is dropped; an unlisted chat's stays. */
      current: ReadonlyMap<string, number | null>
    }

export type ChatArchives = {
  archived: Record<string, BotChatArchive>
  restored: Record<string, number>
}

/** The archive with one edit applied; `now` is this host's clock, as every stored time is. */
export function editChatArchives(
  current: ChatArchives,
  edit: ChatArchiveEdit,
  now: number
): ChatArchives {
  const archived = { ...current.archived }
  const restored = { ...current.restored }
  switch (edit.kind) {
    case 'archive':
      archived[edit.root] = { at: now, activeAt: edit.activeAt, by: 'manual' }
      delete restored[edit.root]
      break
    case 'unarchive':
      delete archived[edit.root]
      restored[edit.root] = now
      break
    case 'archiveMany':
      for (const chat of edit.chats) {
        archived[chat.root] = { at: now, activeAt: chat.activeAt, by: 'manual' }
        delete restored[chat.root]
      }
      break
    case 'unarchiveMany':
      for (const root of edit.roots) {
        delete archived[root]
        restored[root] = now
      }
      break
    case 'auto':
      for (const [root, entry] of Object.entries(archived)) {
        const activeAt = edit.current.get(root)
        if (activeAt === null || (activeAt !== undefined && activeAt > entry.activeAt)) {
          delete archived[root]
        }
      }
      for (const chat of edit.chats) {
        const existing = archived[chat.root]
        // A restore within the idle period wins, and an archive already covering this activity stays.
        if (
          (restored[chat.root] ?? 0) > now - edit.idleMs ||
          (existing && existing.activeAt >= chat.activeAt)
        ) {
          continue
        }
        archived[chat.root] = { at: now, activeAt: chat.activeAt, by: 'auto' }
      }
      for (const [root, at] of Object.entries(restored)) {
        if (at < now - BOT_CHAT_RESTORE_KEEP_MS) {
          delete restored[root]
        }
      }
      break
  }
  const entries = Object.entries(archived)
  if (entries.length <= BOT_CHAT_ARCHIVES_MAX) {
    return { archived, restored }
  }
  return {
    archived: Object.fromEntries(
      entries.toSorted(([, a], [, b]) => b.at - a.at).slice(0, BOT_CHAT_ARCHIVES_MAX)
    ),
    restored
  }
}
