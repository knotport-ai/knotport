import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { WorkspaceSessionState } from '../../../../shared/workspace-session/workspace-session-state-types'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { CachedWorktreeHost } from './twin-repo-session-host'

export type RuntimeWorkspaceSessionDependencies = {
  getStore: () => RuntimeStore | null
  resolveFolderConnectionId: (workspace: FolderWorkspace) => string | null
  hasRuntimeOwnedPtyCandidate: (
    session: WorkspaceSessionState,
    worktreeId: string,
    tabs: WorkspaceSessionState['tabsByWorktree'][string],
    expiredLeaseTabIdsByWorktree?: ReadonlyMap<string, ReadonlySet<string | undefined>>
  ) => boolean
  collectRecentExpiredSshLeaseTabIdsByWorktree?: () => ReadonlyMap<
    string,
    ReadonlySet<string | undefined>
  >
  getCachedWorktrees?: () => readonly CachedWorktreeHost[] | null
}
