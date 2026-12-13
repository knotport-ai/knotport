// Shared identity and directory metadata for per-conversation scoped workspaces (People 1:1 DM & Group chat).

export type ConversationScopeKind = 'people' | 'group'

export const CONVERSATION_SCOPE_WORKSPACE_PREFIX = 'conversation-scope:'

export type ConversationScopeInfo = {
  scopeKey: string
  scopeDir: string
  memoryFilePath: string
  memoryDir: string
  filesDir: string
}

export function conversationScopeWorkspaceId(kind: ConversationScopeKind, scopeId: string): string {
  return `${CONVERSATION_SCOPE_WORKSPACE_PREFIX}${kind}:${scopeId}`
}

export function isConversationScopeWorkspaceId(
  workspaceId: string | null | undefined
): workspaceId is string {
  return (
    typeof workspaceId === 'string' && workspaceId.startsWith(CONVERSATION_SCOPE_WORKSPACE_PREFIX)
  )
}
