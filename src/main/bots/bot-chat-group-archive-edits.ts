// A chat group's own archive as stored with the viewer's groups: the group and the chats it takes
// change in one write, and the write says exactly which chats it changed, so an Undo restores those
// alone. What may be archived was checked against the chats' host before (`bot-chat-archive-host`).
import type { ChatTopic, ChatTopics } from '../../shared/bots/bot-chat-topics'
import type { BotChatArchive } from '../../shared/bots/bot-chat-archive'
import { editChatArchives, type ChatArchiveEdit, type ChatArchives } from './bot-chat-archive-edits'
import { InvalidArgumentError } from '../runtime/rpc/core'

export type ChatGroupArchiveEdit =
  | {
      kind: 'archiveGroup'
      /** null: Ungrouped, which keeps no state of its own. */
      groupId: string | null
      /** The candidates that are open, idle side chats on the host; membership is checked here. */
      chats: readonly { root: string; activeAt: number }[]
      /** Chats that stay in the sidebar without bringing the group back. */
      kept: readonly string[]
    }
  | {
      kind: 'unarchiveGroup'
      groupId: string | null
      /** Exactly these chats; absent, every archived chat of the group. */
      roots?: readonly string[]
    }

type State = Pick<ChatTopics, 'groups' | 'assignments'> & ChatArchives

function namedGroup(state: State, id: string): ChatTopic {
  const group = state.groups.find((g) => g.id === id)
  if (!group) {
    throw new InvalidArgumentError('Unknown chat group')
  }
  return group
}

/** Back in the sidebar: the group's archive and the chats it kept are forgotten. */
export function restoreChatGroup(group: ChatTopic): void {
  delete group.archivedAt
  delete group.archiveKept
}

/** Brings back every archived group one of these chats belongs to, as restoring the chat itself does. */
export function reviveChatGroupsOf(
  state: Pick<ChatTopics, 'groups' | 'assignments'>,
  roots: Iterable<string>
): void {
  for (const root of roots) {
    const groupId = state.assignments[root]?.groupId
    const group = groupId ? state.groups.find((g) => g.id === groupId) : undefined
    if (group?.archivedAt !== undefined && !group.archiveKept?.includes(root)) {
      restoreChatGroup(group)
    }
  }
}

/** Whether a chat lists under this group as stored: Ungrouped also holds chats whose group is gone
 *  or archived. */
function memberOf(state: State, root: string, groupId: string | null): boolean {
  const placed = state.assignments[root]?.groupId ?? null
  if (groupId !== null) {
    return placed === groupId
  }
  const group = placed === null ? undefined : state.groups.find((g) => g.id === placed)
  return !group || group.archivedAt !== undefined
}

/** Applies the edit to `state` in place on this host's clock; returns the chats whose archive changed. */
export function editChatGroupArchive(
  state: State,
  edit: ChatGroupArchiveEdit,
  now: number
): string[] {
  const group = edit.groupId === null ? null : namedGroup(state, edit.groupId)
  const archives: ChatArchives = { archived: state.archived, restored: state.restored }
  let changed: string[]
  let next: ChatArchives
  if (edit.kind === 'archiveGroup') {
    const seen = new Set<string>()
    const chats = edit.chats.filter(({ root, activeAt }) => {
      const existing = archives.archived[root]
      if (seen.has(root) || !memberOf(state, root, edit.groupId)) {
        return false
      }
      seen.add(root)
      // Already archived and still hidden: it was not this archive's to take, nor an Undo's to restore.
      return !existing || existing.activeAt < activeAt
    })
    changed = chats.map((chat) => chat.root)
    next = editChatArchives(archives, { kind: 'archiveMany', chats }, now)
    if (group) {
      const kept = [...new Set(edit.kept)].filter((root) => memberOf(state, root, group.id))
      group.archivedAt = now
      if (kept.length > 0) {
        group.archiveKept = kept
      } else {
        delete group.archiveKept
      }
    }
  } else {
    if (group) {
      restoreChatGroup(group)
    }
    const roots =
      edit.roots ??
      (group
        ? Object.entries(state.assignments).flatMap(([root, placed]) =>
            placed.groupId === group.id ? [root] : []
          )
        : [])
    changed = [...new Set(roots)].filter((root) => archives.archived[root] !== undefined)
    next = editChatArchives(archives, { kind: 'unarchiveMany', roots: changed }, now)
  }
  state.archived = next.archived
  state.restored = next.restored
  return changed
}

/** The chats a chat archive edit brought back to the sidebar: restored by hand, or dropped by an
 *  automatic pass because they were active again since (not because the archive was full). */
export function returningChats(
  edit: ChatArchiveEdit,
  before: Readonly<Record<string, BotChatArchive>>,
  after: Readonly<Record<string, BotChatArchive>>
): string[] {
  switch (edit.kind) {
    case 'unarchive':
      return [edit.root]
    case 'unarchiveMany':
      return [...edit.roots]
    case 'auto':
      return Object.entries(before).flatMap(([root, entry]) => {
        const activeAt = edit.current.get(root)
        return !(root in after) && typeof activeAt === 'number' && activeAt > entry.activeAt
          ? [root]
          : []
      })
    case 'archive':
    case 'archiveMany':
      return []
  }
}
