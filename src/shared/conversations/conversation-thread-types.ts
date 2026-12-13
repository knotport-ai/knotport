// Durable persisted shape for conversation discussion/topic threads (shared between UI state and renderer store).

export type PersistedConversationThread = {
  id: string
  originKind: 'people' | 'group'
  accountId: string
  originId: string
  conversationId: string | null
  title: string
  anchorMessageId: string | null
  anchorAuthorName: string | null
  anchorSnippet: string | null
  createdAt: number
  updatedAt: number
}
