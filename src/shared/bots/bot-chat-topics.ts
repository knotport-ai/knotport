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
}

export function emptyChatTopics(): ChatTopics {
  return { groups: [], assignments: {}, viewMode: 'time', canUndo: false, revision: 0 }
}
