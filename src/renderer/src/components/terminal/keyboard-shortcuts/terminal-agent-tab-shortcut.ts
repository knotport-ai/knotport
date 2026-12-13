import type {
  KeybindingActionId,
  KeybindingOverrides
} from '../../../../../shared/keybindings/types'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { useAppStore } from '../../../store/index'
import type { AppState } from '../../../store/types'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import {
  readAgentLaunchPreferencesForWorktree,
  readAnsweredAgentLaunchPreferencesForWorkspace
} from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import {
  listBoundAgentTabActions,
  resolveDefaultAgentForNewTab,
  resolveDefaultAgentForWorktreeNewTab
} from '@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts'
import { chosenAgentChatUnlearned } from '@/lib/agent-session/launch/inventory/host-chat-program'
import { worktreeLaunchWorkspace } from '@/lib/agent-session/launch/routing/agent-launch-route-input'
import {
  newTabChatAgent,
  newTabTriesChat
} from '@/lib/agent-session/launch/shortcuts/new-tab-surface'

export type TerminalAgentTabShortcut = {
  actionId: KeybindingActionId | null
  agent: TuiAgent | null
  /** Set when the cached list has no usable agent; settles once the workspace's host answers. */
  pendingAgent?: Promise<TuiAgent | null>
  /** New tab without a chat to open: a terminal opens instead. */
  opensTerminal?: true
  /** New tab still waiting on the host: no chat once it answers opens a terminal, not a warning. */
  terminalWhenNoAgent?: true
}

export function readAgentTabShortcutActions(
  activeWorktreeId: string,
  keybindings: KeybindingOverrides
) {
  const state = useAppStore.getState()
  const preferences = readAgentLaunchPreferencesForWorktree(state, activeWorktreeId)
  return [
    {
      actionId: 'tab.new' as const,
      get agent() {
        return newTabChatAgent(
          state,
          activeWorktreeId,
          readNewAgentTabDefault(state, activeWorktreeId)
        )
      }
    },
    { actionId: 'tab.newTerminal' as const, agent: null },
    {
      actionId: 'tab.newAgent' as const,
      get agent() {
        return readNewAgentTabDefault(state, activeWorktreeId)
      }
    },
    ...listBoundAgentTabActions(keybindings, preferences.disabledTuiAgents)
  ]
}

/** The agent New Agent opens right now, or null while the workspace's host hasn't answered. */
export function readNewAgentTabDefault(state: AppState, worktreeId: string): TuiAgent | null {
  const workspace = worktreeLaunchWorkspace(worktreeId)
  const preferences = readAnsweredAgentLaunchPreferencesForWorkspace(state, workspace)
  if (!preferences) {
    return null
  }
  const detectedAgentIds = readDetectedAgentsForWorktree(state, worktreeId)
  const agent = resolveDefaultAgentForNewTab({
    ...preferences,
    detectedAgentIds,
    chatIn: { store: state, worktreeId }
  })
  return agent &&
    !chosenAgentChatUnlearned(state, preferences.defaultTuiAgent, detectedAgentIds, workspace)
    ? agent
    : null
}

export function resolveAgentTabShortcutAction(
  actions: ReturnType<typeof readAgentTabShortcutActions>,
  matchShortcut: (actionId: KeybindingActionId) => boolean
) {
  return actions.find(({ actionId }) => matchShortcut(actionId))
}

export function resolveTerminalAgentTabShortcut({
  activeWorktreeId,
  keybindings,
  matchShortcut,
  includeTerminal = false
}: {
  activeWorktreeId: string
  keybindings: KeybindingOverrides
  matchShortcut: (actionId: KeybindingActionId) => boolean
  includeTerminal?: boolean
}): TerminalAgentTabShortcut {
  const action = resolveAgentTabShortcutAction(
    readAgentTabShortcutActions(activeWorktreeId, keybindings),
    (actionId) => (includeTerminal || actionId !== 'tab.newTerminal') && matchShortcut(actionId)
  )
  if (!action) {
    return { actionId: null, agent: null }
  }
  const { actionId, agent } = action
  if (actionId === 'tab.new') {
    return resolveNewTabShortcut(activeWorktreeId, agent, includeTerminal)
  }
  return actionId === 'tab.newAgent' && !agent
    ? {
        actionId,
        agent,
        pendingAgent: resolveDefaultAgentForWorktreeNewTab(useAppStore.getState, activeWorktreeId)
      }
    : { actionId, agent }
}

function resolveNewTabShortcut(
  worktreeId: string,
  chatAgent: TuiAgent | null,
  includeTerminal: boolean
): TerminalAgentTabShortcut {
  if (chatAgent) {
    return { actionId: 'tab.new', agent: chatAgent }
  }
  const state = useAppStore.getState()
  // A known default that cannot chat here opens a terminal now; only an unanswered host waits.
  if (!newTabTriesChat(state.settings, worktreeId) || readNewAgentTabDefault(state, worktreeId)) {
    // Without includeTerminal the floating panel creates its own terminal.
    return includeTerminal
      ? { actionId: 'tab.new', agent: null, opensTerminal: true }
      : { actionId: null, agent: null }
  }
  return {
    actionId: 'tab.new',
    agent: null,
    pendingAgent: resolveDefaultAgentForWorktreeNewTab(useAppStore.getState, worktreeId).then(
      (agent) => newTabChatAgent(useAppStore.getState(), worktreeId, agent)
    ),
    terminalWhenNoAgent: true
  }
}
