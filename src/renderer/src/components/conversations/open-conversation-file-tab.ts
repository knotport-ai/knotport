import { openLocalBrowserFilePreview } from '@/components/browser-pane/file-popup/browser-file-preview'
import { useAppStore } from '@/store'
import { detectLanguage } from '../../../../shared/editor-language/editor-language-detect'
import { conversationScopeWorkspaceId } from '../../../../shared/conversations/conversation-scope-types'
import { isPathInsideWorktree } from '../../../../shared/terminal/links/terminal-links'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { isConversationOriginActive } from '@/store/slices/ui/conversation-origin-activation'
import {
  conversationOriginKey,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import type { TreeNode } from '../right-sidebar/file-explorer/tree/file-explorer-types'

export function openConversationFileTab(
  origin: ConversationOrigin,
  scopeDir: string,
  node: TreeNode
): void {
  const state = useAppStore.getState()
  if (
    node.isDirectory ||
    !isConversationOriginActive(state, origin) ||
    !isPathInsideWorktree(node.path, scopeDir)
  ) {
    return
  }
  if (openLocalBrowserFilePreview(node.path, true)) {
    return
  }
  const worktreeId = conversationScopeWorkspaceId(origin.kind, origin.originId)
  const fileId = state.openFile(
    {
      filePath: node.path,
      relativePath: node.path,
      worktreeId,
      runtimeEnvironmentId: null,
      language: detectLanguage(node.name),
      mode: 'edit',
      readOnly: true
    },
    { preview: false, selection: 'none' }
  )
  const originKey = conversationOriginKey(origin)
  const existing = state.conversationAssociatedTabsByKey[originKey]?.find(
    (tab) => tab.source === 'file' && tab.tabId === fileId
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
    conversationId: origin.conversationId ?? null,
    kind: 'editor',
    title: node.name,
    worktreeId,
    tabId: fileId,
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
