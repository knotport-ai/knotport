import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import type { AppState } from '@/store/types'
import { readDetectedAgentsForWorktree } from '@/lib/agent-session/launch/inventory/agent-detection-target-inventory'
import { agentChoiceOpensAsChat } from '@/lib/agent-session/launch/inventory/host-chat-program'
import { worktreeLaunchWorkspace } from '@/lib/agent-session/launch/routing/agent-launch-route-input'

/**
 * Owner decision: New tab (Cmd/Ctrl+T, or Enter in an empty + menu) opens the default agent's chat
 * while new agent tabs open as chat. Set to false to make New tab always open a terminal.
 */
export const NEW_TAB_FOLLOWS_AGENT_DEFAULT_SURFACE = true

/** A person who chose terminals for new agent tabs keeps New tab a terminal. */
export function newTabTriesChat(
  settings: Pick<GlobalSettings, 'agentDefaultSurface'> | null | undefined,
  worktreeId: string
): boolean {
  return (
    NEW_TAB_FOLLOWS_AGENT_DEFAULT_SURFACE &&
    settings?.agentDefaultSurface === 'chat' &&
    // The floating terminal panel is the terminal one keystroke away, so New tab there stays one.
    worktreeId !== FLOATING_TERMINAL_WORKTREE_ID
  )
}

/** The default agent when it opens as a chat in this workspace; otherwise New tab opens a terminal, never an agent TUI. */
export function newTabChatAgent(
  state: AppState,
  worktreeId: string,
  defaultAgent: TuiAgent | null
): TuiAgent | null {
  return defaultAgent &&
    newTabTriesChat(state.settings, worktreeId) &&
    agentChoiceOpensAsChat(
      state,
      defaultAgent,
      worktreeLaunchWorkspace(worktreeId),
      readDetectedAgentsForWorktree(state, worktreeId)
    )
    ? defaultAgent
    : null
}
