import type { CmdJProjectSearchResult } from '@/components/cmd-j/palette-project-results'
import { selectActivityInboxEnabled } from '@/lib/activity-center-enabled'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { queueWorkspaceActivationTerminalFocus } from '@/lib/workspace/activation/workspace-activation-terminal-focus'
import { pickPrimaryWorktreeForRepo } from '@/lib/workspace/code-tools/open-workspace-code-tools'
import { getPaletteWorktreeExecutionHostId } from '@/lib/workspace/search/palette-repo-resolution'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'

export function activatePaletteProjectTarget({
  result,
  recordFeatureInteraction,
  dismissForSelection,
  focusFallbackSurface
}: {
  result: CmdJProjectSearchResult
  recordFeatureInteraction: AppState['recordFeatureInteraction']
  dismissForSelection: () => void
  focusFallbackSurface: () => void
}): void {
  const state = useAppStore.getState()
  const initialProjectGroupId =
    result.kind === 'project-group' ? result.id.slice('project-group:'.length) : undefined
  const repos =
    result.kind === 'project'
      ? [result.repo]
      : state.repos.filter((repo) => repo.projectGroupId === initialProjectGroupId)
  const targetRepoId = repos[0]?.id ?? null
  const targetWorktree =
    repos.map((repo) => pickPrimaryWorktreeForRepo(state, repo.id)).find(Boolean) ?? null

  if (targetWorktree) {
    const executionHostId = getPaletteWorktreeExecutionHostId(targetWorktree)
    const activation = activateAndRevealWorkspace(targetWorktree.id, {
      navigationIntent: 'user-open',
      showWorkspaceList: selectActivityInboxEnabled(state),
      ...(executionHostId ? { executionHostId } : {})
    })
    if (!activation) {
      return
    }
    recordFeatureInteraction('cmd-j-workspace-open')
    dismissForSelection()
    if (!queueWorkspaceActivationTerminalFocus(targetWorktree.id, activation)) {
      focusFallbackSurface()
    }
    return
  }

  recordFeatureInteraction('cmd-j')
  dismissForSelection()
  state.openModal('new-workspace-composer', {
    ...(targetRepoId ? { initialRepoId: targetRepoId } : {}),
    ...(initialProjectGroupId ? { initialProjectGroupId } : {}),
    telemetrySource: 'command_palette'
  })
}
