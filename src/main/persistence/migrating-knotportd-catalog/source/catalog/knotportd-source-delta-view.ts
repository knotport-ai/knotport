// Export only additions from older builds by subtracting prior migrations from a profile copy.
import type {
  KnotportdMigrationCatalogPayload,
  KnotportdMigrationDormantStatePayload,
  KnotportdMigrationManifest,
  KnotportdMigrationManifestSource
} from '../../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { subtractKnotportdSourceCatalogState } from './knotportd-source-catalog-subtraction'
import {
  collectKnotportdMigrationUntransferredDependencyCensus,
  type KnotportdMigrationSourceDependencyCensus
} from '../sessions/knotportd-source-dependency-census'
import { subtractKnotportdMigrationSourceDormantState } from '../dormancy/knotportd-source-dormant-subtraction'
import { collectKnotportdMigrationSourceDormantState } from '../dormancy/knotportd-source-dormant-state'
import { subtractKnotportdMigrationScopeWorkspaceSession } from '../sessions/knotportd-source-workspace-session-subtraction'

export type KnotportdMigrationDeltaView = {
  getRepos: () => Repo[]
  getFolderWorkspaces: () => FolderWorkspace[]
  getProjectGroups: () => ProjectGroup[]
  collectKnotportdMigrationSourceDormantState: (
    source: KnotportdMigrationManifestSource,
    catalog: KnotportdMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ) => KnotportdMigrationDormantStatePayload
  inspectKnotportdMigrationUntransferredDependencies: (
    manifest: KnotportdMigrationManifest
  ) => KnotportdMigrationSourceDependencyCensus
}

/** moved includes today's edits to previously migrated rows. */
export function createKnotportdMigrationDeltaView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  moved: KnotportdMigrationManifest
): KnotportdMigrationDeltaView {
  const state = structuredClone(runtime.state)
  subtractKnotportdSourceCatalogState(state, moved)
  subtractKnotportdMigrationSourceDormantState(state, moved)
  // The server owns the moved projects' tabs now, even ones the older build left unmovable.
  subtractKnotportdMigrationScopeWorkspaceSession(state, moved)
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
