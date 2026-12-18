import { stageConversationContext } from './pending-conversation-context'
import { isConversationOriginActive } from '@/store/slices/ui/conversation-origin-activation'
import { toast } from 'sonner'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { readBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationAssociatedTab,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import { resolveSessionWorkerWorkspace } from '@/components/forward-message/handoff-target-matching'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { Bot } from '../../../../shared/bot-types'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  buildConversationInheritedContextPrompt,
  getConversationContextSnapshot,
  type ConversationContextSnapshot
} from './conversation-context-snapshot'

export type ConversationAgentLaunchArgs = {
  origin: ConversationOrigin
  conversationTitle: string
  agent: TuiAgent
  inheritContext: boolean
  folderWorkspaceId?: string | null
  bot?: Bot | null
  snapshot?: ConversationContextSnapshot | null
}

export type ConversationToolKind = 'terminal' | 'browser' | 'markdown'

export function resolveConversationWorkspace(
  origin: ConversationOrigin,
  options?: { folderWorkspaceId?: string | null; bot?: Bot | null }
): { worktreeId: string; workspacePath: string } {
  const state = useAppStore.getState()
  const bots = readBots()
  if (options?.bot) {
    const botWorktreeId = folderWorkspaceKey(options.bot.folderWorkspaceId)
    const known = state.getKnownWorktreeById(botWorktreeId)
    return {
      worktreeId: botWorktreeId,
      workspacePath: known?.path ?? options.bot.folder
    }
  }
  const snapshot = getConversationContextSnapshot(origin)
  const preferredFolderId = options?.folderWorkspaceId ?? snapshot?.folderWorkspaceId ?? null
  const preferredWorktreeId = preferredFolderId ? folderWorkspaceKey(preferredFolderId) : null
  return resolveSessionWorkerWorkspace(state, bots, preferredWorktreeId, null)
}

/**
 * Launches a new agent chat tab directly associated with a People DM or Group conversation.
 * When `inheritContext` is true, seeds the agent with the conversation's recent messages;
 * when false (`Start fresh`), opens a clean chat with zero inherited context.
 */
export function launchConversationAgentChat({
  origin,
  conversationTitle,
  agent,
  inheritContext,
  folderWorkspaceId,
  bot = null,
  snapshot: providedSnapshot
}: ConversationAgentLaunchArgs): ConversationAssociatedTab | null {
  const store = useAppStore.getState()
  const workspace = resolveConversationWorkspace(origin, { folderWorkspaceId, bot })
  const snapshot = providedSnapshot ?? getConversationContextSnapshot(origin)
  const prompt =
    inheritContext && snapshot
      ? buildConversationInheritedContextPrompt(snapshot)
      : inheritContext
        ? origin.kind === 'people'
          ? `Inherited context from People DM with ${conversationTitle}.`
          : `Inherited context from Group "${conversationTitle}".`
        : undefined

  const outcome = launchAgentInNewTabWithOutcome({
    requestId: createNonSecureContextUuid(),
    agent,
    worktreeId: workspace.worktreeId,
    ...(workspace.workspacePath ? { initialCwd: workspace.workspacePath } : {}),
    // Only structured chat can deliver private context without pasting it into a terminal.
    ...(prompt ? { requestedSurface: 'chat' as const } : {}),
    activate: false,
    launchSource: 'tab_bar_quick_launch'
  })

  if (!outcome || 'refused' in outcome) {
    return null
  }

  let tabId: string | null =
    outcome.surface.kind === 'local-chat' || outcome.surface.kind === 'local-terminal'
      ? outcome.surface.tabId
      : null
  let sessionId: string | null = null

  if (tabId) {
    const unified = (useAppStore.getState().unifiedTabsByWorktree[workspace.worktreeId] ?? []).find(
      (candidate) => candidate.id === tabId && candidate.contentType === 'agent-session'
    )
    if (unified) {
      sessionId = unified.entityId
    }
  }

  const now = Date.now()
  const id = sessionId ?? tabId ?? `conv-agent-${createNonSecureContextUuid()}`
  const agentLabel = getAgentLabel(agent)
  const title = bot ? `${bot.name} · ${agentLabel}` : `${agentLabel} chat`

  const entry: ConversationAssociatedTab = {
    id,
    originKind: origin.kind,
    accountId: origin.accountId,
    originId: origin.originId,
    conversationId: origin.conversationId ?? snapshot?.conversationId ?? null,
    kind: 'agent-chat',
    title,
    worktreeId: workspace.worktreeId,
    tabId,
    sessionId,
    agent,
    botId: bot?.id ?? null,
    botHostId: bot?.hostId ?? null,
    botName: bot?.name ?? null,
    source: 'new-chat',
    inheritedContext: inheritContext,
    createdAt: now,
    updatedAt: now
  }

  store.attachConversationTab(entry, { activate: true })

  const originKey = conversationOriginKey(origin)
  if (prompt) {
    stageConversationContext(
      prompt,
      () => {
        const state = useAppStore.getState()
        if (
          !isConversationOriginActive(state, origin) ||
          state.activeAssociatedTabByConversation[originKey] !== entry.id
        ) {
          return undefined
        }
        return state.conversationAssociatedTabsByKey[originKey]?.find((tab) => tab.id === entry.id)
      },
      useAppStore.subscribe
    )
  }
  if (outcome.structuredSettlement) {
    void outcome.structuredSettlement.then((settled) => {
      if (settled.kind === 'structured' || settled.kind === 'visibility-unknown') {
        const unified = (
          useAppStore.getState().unifiedTabsByWorktree[workspace.worktreeId] ?? []
        ).find(
          (candidate) =>
            candidate.contentType === 'agent-session' && candidate.entityId === settled.sessionId
        )
        useAppStore.getState().updateConversationAssociatedTab(originKey, entry.id, {
          sessionId: settled.sessionId,
          ...(unified ? { tabId: unified.id } : {})
        })
      }
    })
  }

  return entry
}

/** Opens a Terminal, Browser, or Markdown scratch tab attached to a People DM or Group conversation. */
export async function launchConversationToolTab({
  origin,
  tool,
  folderWorkspaceId
}: {
  origin: ConversationOrigin
  tool: ConversationToolKind
  folderWorkspaceId?: string | null
}): Promise<ConversationAssociatedTab | null> {
  const store = useAppStore.getState()
  const workspace = resolveConversationWorkspace(origin, { folderWorkspaceId })
  const now = Date.now()

  if (tool === 'terminal') {
    const created = store.createTab(workspace.worktreeId, undefined, undefined, {
      activate: false,
      ...(workspace.workspacePath ? { startupCwd: workspace.workspacePath } : {})
    })
    const entry: ConversationAssociatedTab = {
      id: created.id,
      originKind: origin.kind,
      accountId: origin.accountId,
      originId: origin.originId,
      conversationId: origin.conversationId ?? null,
      kind: 'terminal',
      title: created.title || 'Terminal',
      worktreeId: workspace.worktreeId,
      tabId: created.id,
      sessionId: null,
      agent: null,
      botId: null,
      botHostId: null,
      botName: null,
      source: 'tool',
      inheritedContext: false,
      createdAt: now,
      updatedAt: now
    }
    store.attachConversationTab(entry, { activate: true })
    return entry
  }

  if (tool === 'browser') {
    const created = store.createBrowserTab(workspace.worktreeId, 'about:blank')
    const entry: ConversationAssociatedTab = {
      id: created.id,
      originKind: origin.kind,
      accountId: origin.accountId,
      originId: origin.originId,
      conversationId: origin.conversationId ?? null,
      kind: 'browser',
      title: created.title || 'Browser',
      worktreeId: workspace.worktreeId,
      tabId: created.id,
      sessionId: null,
      agent: null,
      botId: null,
      botHostId: null,
      botName: null,
      source: 'tool',
      inheritedContext: false,
      createdAt: now,
      updatedAt: now
    }
    store.attachConversationTab(entry, { activate: true })
    return entry
  }

  // Markdown scratch file.
  const prevWorktreeId = store.activeWorktreeId
  if (!prevWorktreeId) {
    store.setActiveWorktree(workspace.worktreeId)
  }
  const activeGroupId =
    useAppStore.getState().activeGroupIdByWorktree[workspace.worktreeId] ?? 'default'
  try {
    await store.openNewMarkdownInActiveWorkspace(activeGroupId)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return null
  }
  const latestState = useAppStore.getState()
  const activeFileId = latestState.activeFileId
  const latestFile = activeFileId ? latestState.openFiles.find((f) => f.id === activeFileId) : null
  const entry: ConversationAssociatedTab = {
    id: activeFileId ?? `conv-md-${createNonSecureContextUuid()}`,
    originKind: origin.kind,
    accountId: origin.accountId,
    originId: origin.originId,
    conversationId: origin.conversationId ?? null,
    kind: 'editor',
    title: latestFile?.filePath.split(/[\\/]/).pop() || 'Untitled.md',
    worktreeId: workspace.worktreeId,
    tabId: activeFileId ?? null,
    sessionId: null,
    agent: null,
    botId: null,
    botHostId: null,
    botName: null,
    source: 'tool',
    inheritedContext: false,
    createdAt: now,
    updatedAt: now
  }
  latestState.attachConversationTab(entry, { activate: true })
  return entry
}
