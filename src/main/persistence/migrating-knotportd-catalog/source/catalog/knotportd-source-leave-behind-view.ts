// Offer "Move anyway" only when a consent-free preview shows it clears the blockers.
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { collectKnotportdMigrationUntransferredDependencyCensus } from '../sessions/knotportd-source-dependency-census'
import { collectKnotportdMigrationSourceDormantState } from '../dormancy/knotportd-source-dormant-state'
import type { KnotportdMigrationDeltaView } from './knotportd-source-delta-view'

export function createKnotportdMigrationLeaveBehindView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  targetId: string
): KnotportdMigrationDeltaView {
  // Read-only collectors make a shallow copy sufficient.
  const state = {
    ...runtime.state,
    sshTargets: runtime.state.sshTargets.map((target) =>
      target.id === targetId
        ? { ...target, managedServerLeaveBehind: { confirmedAt: new Date(0).toISOString() } }
        : target
    )
  }
  const storage = runtime.terminalScrollbackSnapshotStorage
  return {
    getRepos: () => state.repos,
    getFolderWorkspaces: () => state.folderWorkspaces,
    getProjectGroups: () => state.projectGroups,
    collectKnotportdMigrationSourceDormantState: (source, catalog, destinationEnvironmentId) =>
      collectKnotportdMigrationSourceDormantState(
        state,
        source,
        catalog,
        storage,
        destinationEnvironmentId
      ).payload,
    inspectKnotportdMigrationUntransferredDependencies: (manifest) =>
      collectKnotportdMigrationUntransferredDependencyCensus(state, manifest, storage)
  }
}
