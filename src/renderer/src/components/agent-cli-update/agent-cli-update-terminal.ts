import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { webRuntimeState } from '@/web/runtime/client/web-runtime-session'
import { resolveWorktreeResourceTarget } from '@/runtime/hosts/platform/execution-host-facts'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { createWebRuntimeSessionTerminalOnHost } from '@/runtime/hosted-terminals/creation/web-runtime-terminal-creation'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'

type UpdateHostWorkspace = { worktreeId: string; environmentId: string | null }

/** A URL is opened, not run: some CLIs are only updated from their download page. */
export function isAgentCliUpdateLink(command: string): boolean {
  return /^https?:\/\//i.test(command.trim())
}

function workspaceOnHost(
  state: AppState,
  worktreeId: string,
  hostKey: string
): UpdateHostWorkspace | null {
  const host = resolveWorktreeResourceTarget(state, worktreeId).host
  const environmentId = host?.kind === 'runtime' ? host.environmentId : null
  if (host?.kind === 'ssh' || !host) {
    return null
  }
  if (hostKey !== '') {
    return environmentId === hostKey ? { worktreeId, environmentId } : null
  }
  // A web client's "this computer" is the runtime it is paired with (Tauri's own knotportd).
  const local =
    environmentId === null ||
    (isWebClientLocation() && environmentId === webRuntimeState.activeEnvironment?.id)
  return local ? { worktreeId, environmentId } : null
}

/** The active workspace when it runs on the CLI's host, else the first one that does. */
export function findAgentCliUpdateWorkspace(
  state: AppState,
  hostKey: string
): UpdateHostWorkspace | null {
  const active = state.activeWorktreeId
  if (active) {
    const match = workspaceOnHost(state, active, hostKey)
    if (match) {
      return match
    }
  }
  for (const worktrees of Object.values(selectWorktreesByRepo(state))) {
    for (const worktree of worktrees) {
      const match = workspaceOnHost(state, worktree.id, hostKey)
      if (match) {
        return match
      }
    }
  }
  return null
}

/** Opens a visible terminal on the CLI's host running its update command; false when none opened. */
export async function runAgentCliUpdateInTerminal(
  hostKey: string,
  command: string
): Promise<boolean> {
  const workspace = findAgentCliUpdateWorkspace(useAppStore.getState(), hostKey)
  if (!workspace) {
    return false
  }
  const { worktreeId, environmentId } = workspace
  try {
    if (environmentId) {
      const outcome = await createWebRuntimeSessionTerminalOnHost(
        { worktreeId, environmentId, command, viewMode: 'terminal', activate: true },
        { userAct: true }
      )
      if (outcome.status === 'failed') {
        return false
      }
    } else {
      const store = useAppStore.getState()
      const tab = store.createTab(worktreeId, undefined, undefined, {
        pendingStartup: { command },
        viewMode: 'terminal'
      })
      store.setActiveTabType('terminal', worktreeId)
      persistAgentLaunchTabOrder(worktreeId, tab.id)
    }
    activateAndRevealWorktree(worktreeId)
    return true
  } catch {
    toast.error(
      translate(
        'auto.store.slices.worktrees.localBaseRefUnshallowFailed',
        'Could not open a terminal for this workspace'
      )
    )
    return false
  }
}

/** For a CLI Knotport can't update itself: the user runs its command in a terminal. Resolves whether it copied. */
export function copyAgentCliUpdateCommand(
  command: string,
  t: Translate,
  // Off when the button itself shows that it copied.
  { announce = true }: { announce?: boolean } = {}
): Promise<boolean> {
  return window.api.ui.writeClipboardText(command).then(
    () => {
      if (announce) {
        toast.success(t('agentCliUpdate.commandCopied', 'Command copied'))
      }
      return true
    },
    () => {
      toast.error(t('agentCliUpdate.commandNotCopied', 'Could not copy the command'))
      return false
    }
  )
}
