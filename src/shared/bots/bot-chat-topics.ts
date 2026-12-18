import type { BotChatArchive } from './bot-chat-archive'

export type ChatTopic = {
  id: string
  name: string
  order: number
  collapsed: boolean
  nameLocked: boolean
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
}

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
