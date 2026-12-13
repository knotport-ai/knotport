import { useAppStore } from '@/store/index'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'

/** Opens a Knotport terminal tab beside the chat that follows a background command's output.
 *  `follow` comes from the host, quoted for its own shell; false when no workspace takes the tab. */
export function openWorkerDockCommandTerminal(
  opener: HTMLElement,
  follow: string,
  label: string
): boolean {
  // The chat's own tab group, so the terminal opens next to it on the chat's host.
  const panel = opener.closest<HTMLElement>('[data-tab-group-body-id][data-worktree-id]')
  const store = useAppStore.getState()
  const worktreeId = panel?.dataset.worktreeId ?? store.activeWorktreeId
  if (!worktreeId) {
    return false
  }
  const tab = store.createTab(worktreeId, panel?.dataset.tabGroupBodyId, undefined, {
    quickCommandLabel: label,
    pendingStartup: { command: follow }
  })
  // An editor in front would keep the new tab out of sight.
  store.setActiveTabType('terminal', worktreeId)
  persistAgentLaunchTabOrder(worktreeId, tab.id)
  return true
}
