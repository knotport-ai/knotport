import { isBotAgent, type BotAgent } from '../../../../../shared/bot-types'
import { toast } from 'sonner'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { readBots } from '@/lib/bot-catalog'
import { startBotGroupThread } from '@/lib/bot-group-catalog'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { startAndOpenBotChat } from '@/components/bots/bot-session-open'
import {
  launchBotTopicOrHomeChat,
  resolveActiveOwningOrDefaultBot
} from '@/components/bots/use-worktree-bot'
import {
  resolveWorkspaceAction,
  startWorkspaceAgentSession
} from '@/components/bots/workspace-agent-target'
import { resolveWorkspaceAgent } from '../../../../../shared/bots/workspace-agent-resolution'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { useAppStore } from '../../../store/index'
import type { TerminalAgentTabShortcut } from './terminal-agent-tab-shortcut'
import { createFloatingWorkspaceTerminalTab } from '@/components/floating-terminal/workspace/floating-workspace-tab-creation'

function launchBotChatForWorkspace(worktreeId: string | null, agent?: BotAgent): boolean {
  const bots = readBots()
  const botContext = resolveWorkspaceAgent(bots, worktreeId)
  if (botContext) {
    const resolved = resolveWorkspaceAction(botContext.agent, worktreeId)
    const onError = (error: unknown): void => void toast.error(botErrorMessage(error))
    const start = () => startWorkspaceAgentSession(resolved.agent, { agent }, resolved.workspaceId)
    if (resolved.isOwnWorkspace) {
      startAndOpenBotChat(resolved.agent, start, onError)
    } else {
      void start()
        .then((sessionId) =>
          activateAiVaultStructuredSession(
            { structuredSession: { workspaceId: resolved.workspaceId, sessionId } },
            undefined,
            resolved.activationTarget
          )
        )
        .catch(onError)
    }
    return true
  }

  if (worktreeId) {
    const group = readBotGroups().find(
      (candidate) => folderWorkspaceKey(candidate.folderWorkspaceId) === worktreeId
    )
    if (group) {
      void startBotGroupThread(group).catch((error: unknown) => toast.error(botErrorMessage(error)))
      return true
    }
  }

  const targetBot = resolveActiveOwningOrDefaultBot(worktreeId)
  if (targetBot) {
    launchBotTopicOrHomeChat(targetBot, 'topic', agent)
    return true
  }
  return false
}

export function launchAgentTabShortcut(
  worktreeId: string,
  _shortcut: Pick<TerminalAgentTabShortcut, 'agent' | 'pendingAgent' | 'terminalWhenNoAgent'>,
  isTargetCurrent: () => boolean,
  options: { groupId?: string; openTerminal?: () => void } = {}
): void {
  if (!isTargetCurrent()) {
    return
  }
  if (!launchBotChatForWorkspace(worktreeId)) {
    options.openTerminal?.()
  }
}

export function launchFloatingWorkspaceAgentShortcut(
  _shortcut: Pick<TerminalAgentTabShortcut, 'agent' | 'pendingAgent'>
): void {
  launchBotChatForWorkspace(useAppStore.getState().activeWorktreeId)
}

/** Open what a resolved new-tab shortcut asks for, routing all AI chats through Bots or Groups. */
export function dispatchAgentTabShortcut(
  activeWorktreeId: string,
  shortcut: TerminalAgentTabShortcut,
  floatingWorkspaceFocused: boolean,
  openWorkspaceTerminal: () => void
): void {
  if (shortcut.actionId === 'tab.newTerminal' || shortcut.opensTerminal) {
    if (floatingWorkspaceFocused) {
      void createFloatingWorkspaceTerminalTab(useAppStore.getState())
    } else {
      openWorkspaceTerminal()
    }
    return
  }
  const selected =
    shortcut.actionId?.startsWith('tab.newAgent.') && shortcut.agent && isBotAgent(shortcut.agent)
      ? shortcut.agent
      : undefined
  if (!launchBotChatForWorkspace(activeWorktreeId, selected)) {
    if (floatingWorkspaceFocused) {
      void createFloatingWorkspaceTerminalTab(useAppStore.getState())
    } else {
      openWorkspaceTerminal()
    }
  }
}
