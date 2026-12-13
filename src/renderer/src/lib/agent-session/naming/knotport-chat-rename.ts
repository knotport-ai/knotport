// Rename chat for Bot topic chats: saves the user-authored name on the owning host and clears
// any legacy tab alias so the sidebar, Chats tab, open tab, and pane header stay in sync.
import { useCallback, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { supportsStructuredAgentSessionRename } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import {
  executionHostIdForStructuredTarget,
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { dropLegacyAlias } from '@/runtime/native-chat/naming/structured-chat-rename'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { botChatOffersRename, type BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import { STRUCTURED_AGENT_SESSION_RENAME_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { normalizeAgentSessionConversationName } from '../../../../../shared/agent-session/conversation-naming/agent-session-conversation-name'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { lastVerifiedRuntimeStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'

type RenameResult = { name: string | null; applied: boolean }

function runtimeEnvironmentOf(hostId: ExecutionHostId): string | null {
  const host = parseRoutableExecutionHostId(hostId)
  return host?.kind === 'runtime' ? host.environmentId : null
}

function hostUpdateReason(hostLabel: string, t: Translate = translate): string {
  return t('chats.rename.updateHost', 'Update {{host}} to rename chats', { host: hostLabel })
}

/** Why the host can't rename chats: an older paired server. Null while unknown, so a click asks. */
export function useKnotportChatRenameHostReason(hostId: ExecutionHostId): string | null {
  const t = useTranslate()
  const environmentId = runtimeEnvironmentOf(hostId)
  const label = useAppStore((s) => selectExecutionHostDisplayLabel(s, hostId))
  const lacksRename = useRuntimeHostStatusSelector(environmentId, (entry) => {
    const capabilities = environmentId ? lastVerifiedRuntimeStatus(entry)?.capabilities : null
    return capabilities
      ? !capabilities.includes(STRUCTURED_AGENT_SESSION_RENAME_RUNTIME_CAPABILITY)
      : false
  })
  return lacksRename ? hostUpdateReason(label, t) : null
}

export type KnotportBotChatRenameTarget = {
  hostId: ExecutionHostId
  /** The active session in the chat's /clear lineage (`liveSessionId ?? chatId`). */
  sessionId: string
  /** The chat's root session ID (`chatId`), when different from `sessionId`. */
  rootSessionId?: string
  folderWorkspaceId: string
  name: string
}

/** Saves a Bot chat's title on the host that owns it and clears any stale local tab alias. */
export async function renameKnotportBotChat({
  hostId,
  sessionId,
  rootSessionId,
  folderWorkspaceId,
  name
}: KnotportBotChatRenameTarget): Promise<string> {
  const normalized = normalizeAgentSessionConversationName(name)
  if (normalized === null) {
    throw new Error(translate('components.tab.bar.chatRename.empty', "A chat name can't be empty"))
  }
  const target = structuredAgentSessionTargetForHost(hostId)
  if (!target) {
    throw new Error(translate('components.tab.bar.chatRename.failed', "Couldn't rename this chat"))
  }
  if (!(await supportsStructuredAgentSessionRename(target))) {
    const label = selectExecutionHostDisplayLabel(useAppStore.getState(), hostId)
    throw new Error(hostUpdateReason(label))
  }
  let result: RenameResult
  try {
    result = await callRuntimeRpc<RenameResult>(target, 'agentSession.rename', {
      sessionId,
      name: normalized
    })
  } catch (error) {
    console.warn('[knotport-chat-rename] rename failed', error)
    throw new Error(translate('components.tab.bar.chatRename.failed', "Couldn't rename this chat"))
  }
  if (!result?.applied) {
    throw new Error(translate('components.tab.bar.chatRename.failed', "Couldn't rename this chat"))
  }
  const savedName = result.name ?? normalized
  const workspaceId = folderWorkspaceKey(folderWorkspaceId)
  const sessionIds = new Set([sessionId, ...(rootSessionId ? [rootSessionId] : [])])
  const openTabs = useAppStore.getState().unifiedTabsByWorktree[workspaceId] ?? []
  const owner = executionHostIdForStructuredTarget(target)
  await Promise.all(
    openTabs
      .filter(
        (tab) =>
          tab.contentType === 'agent-session' &&
          sessionIds.has(tab.entityId) &&
          tab.customLabel !== null
      )
      .map((tab) =>
        dropLegacyAlias(
          useAppStore.getState,
          tab,
          tab.customLabel ?? null,
          owner,
          structuredAgentSessionOwnerForTab
        )
      )
  )
  return savedName
}

export function useRenameKnotportBotChat(): (
  target: KnotportBotChatRenameTarget
) => Promise<string> {
  return useCallback((target) => renameKnotportBotChat(target), [])
}

/** Shared inline-rename controller for Bot chat rows in both the sidebar and the Chats panel. */
export function useBotChatInlineRename({
  bot,
  chat,
  serverTitle,
  onCommitted
}: {
  bot: Pick<Bot, 'hostId' | 'id' | 'folderWorkspaceId'>
  chat: BotChatTreeChat
  serverTitle: string
  onCommitted: () => void
}) {
  const renameChat = useRenameKnotportBotChat()
  const isSharedBot = useSharedBotHostOf(bot.hostId) !== null
  const [beginRename, setBeginRename] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [pendingTitle, setPendingTitle] = useState<{
    chatId: string
    from: string
    to: string
  } | null>(null)
  const canRename = !isSharedBot && botChatOffersRename(chat)
  const title =
    pendingTitle && pendingTitle.chatId === chat.chatId && serverTitle === pendingTitle.from
      ? pendingTitle.to
      : serverTitle
  const handleRename = async (nextName: string): Promise<void> => {
    const savedName = await renameChat({
      hostId: bot.hostId,
      sessionId: chat.liveSessionId ?? chat.chatId,
      rootSessionId: chat.chatId,
      folderWorkspaceId: bot.folderWorkspaceId,
      name: nextName
    })
    setPendingTitle({ chatId: chat.chatId, from: serverTitle, to: savedName })
    onCommitted()
  }
  return {
    title,
    canRename,
    renaming,
    setRenaming,
    beginRename,
    requestRename: canRename ? () => setBeginRename(true) : undefined,
    consumeBeginRename: () => setBeginRename(false),
    handleRename
  }
}
