import type { BotChatArchive } from './bot-chat-archive'

export type ChatTopic = {
  id: string
  name: string
  order: number
  collapsed: boolean
  nameLocked: boolean
  /** When the owner archived the group itself (History › Archived); absent while it is active. */
  archivedAt?: number
  /** Member chats (by /clear root) the archive left in the sidebar because they were pinned or busy
   *  then. Only these stay listed without bringing the group back. */
  archiveKept?: string[]
}

export type ChatPlacement = {
  groupId: string | null
  order: number
  source: 'agent' | 'manual'
  locked: boolean
}

export type ChatTopics = {
  groups: ChatTopic[]
  assignments: Record<string, ChatPlacement>
  viewMode: 'time' | 'topic'
  canUndo: boolean
  revision: number
  /** The viewer's archived side chats by /clear root. Absent from older hosts, which keep none. */
  archived?: Record<string, BotChatArchive>
  /** When each chat was last restored from the archive. Absent from older hosts. */
  restored?: Record<string, number>
  /** Whether the host archives groups themselves (`archiveGroup`). Absent from older hosts, where
   *  Archive group only archives the chats in it. */
  groupArchive?: boolean
  /** The viewer muted this bot: its chats count nothing on any of their devices. */
  muted?: boolean
}

/** A group archive or restore as written: the topics after it, and exactly the chats (by /clear root)
 *  whose archive that write changed, so an Undo touches those alone. */
export type ChatGroupArchiveResult = ChatTopics & { chatIds: string[] }

export function emptyChatTopics(): ChatTopics {
  return {
    groups: [],
    assignments: {},
    viewMode: 'time',
    canUndo: false,
    revision: 0,
    archived: {},
    restored: {}
  }
}
