import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import { isConversationOriginActive } from '@/store/slices/ui/conversation-origin-activation'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import { conversationScopeWorkspaceId } from '../../../../../shared/conversations/conversation-scope-types'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'

/** Opens a shared doc beside its chat, or returns to the tab it is already open in. */
export function openGroupDocumentTab(
  origin: ConversationOrigin & { conversationId: ConversationId },
  document: { documentId: string; title: string }
): void {
  const state = useAppStore.getState()
  if (!isConversationOriginActive(state, origin)) {
    return
  }
  const existing = state.conversationAssociatedTabsByKey[conversationOriginKey(origin)]?.find(
    (tab) => tab.kind === 'document' && tab.tabId === document.documentId
  )
  if (existing) {
    state.selectConversationAssociatedTab(origin, existing.id)
    return
  }
  const now = Date.now()
  state.attachConversationTab({
    id: createNonSecureContextUuid(),
    originKind: origin.kind,
    accountId: origin.accountId,
    originId: origin.originId,
    conversationId: origin.conversationId,
    kind: 'document',
    title: document.title,
    worktreeId: conversationScopeWorkspaceId(origin.kind, origin.originId),
    tabId: document.documentId,
    sessionId: null,
    agent: null,
    botId: null,
    botHostId: null,
    botName: null,
    source: 'file',
    inheritedContext: false,
    createdAt: now,
    updatedAt: now
  })
}
