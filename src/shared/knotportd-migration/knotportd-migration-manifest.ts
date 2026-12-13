import type { FolderWorkspace } from '../folder-workspaces/folder-workspace-types'
import type { Automation } from '../automations/automation-definition'
import type { AutomationRun } from '../automations/history/automation-run'
import type { KnotportdMigrationManifestVersion } from './knotportd-migration-manifest-validation'
import type { ProjectGroup } from '../project/groups/project-group-types'
import type { Repo } from '../repository/repo-types'
import type { SparsePreset } from '../worktree/create-types'
import type { WorkspaceLineage, WorktreeLineage } from '../worktree/lineage-types'
import type { WorktreeMeta } from '../worktree/meta-types'
import type { RetiredNameRegistry } from '../worktree/naming/retired-name-registry'
import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'
import type { KnotportdMigrationClientStatePayload } from './knotportd-migration-client-state'
import type {
  KnotportdMigrationSnapshotUploadState,
  KnotportdMigrationTerminalScrollbackSnapshot
} from './knotportd-migration-scrollback'
import type { KnotportdMigrationBlobUploadState } from './knotportd-migration-blob-transfer'

import { isRecord } from './knotportd-migration-manifest-fields'

/** The relay-era SSH source: on the wire it never carries `kind` (see knotportd-migration-source-kind). */
export type KnotportdMigrationSshManifestSource = {
  sshTargetId: string
  sshTargetGeneration: number | null
  targetLabel: string
}

/** Explicit desktop WSL project scope prevents destination path inference; generation orders delta moves. */
export type KnotportdMigrationLocalWslManifestSource = {
  kind: 'local-wsl'
  distro: string
  /** The distro's registry id, when known: a re-registered distro of the same name is another one. */
  distroGuid?: string
  scopeRepoIds: string[]
  scopeFolderWorkspaceIds: string[]
  generation: number
}

export type KnotportdMigrationManifestSource =
  | KnotportdMigrationSshManifestSource
  | KnotportdMigrationLocalWslManifestSource

export type KnotportdMigrationCatalogPayload = {
  repositories: Repo[]
  projectGroups: ProjectGroup[]
  folderWorkspaces: FolderWorkspace[]
  dormantState?: KnotportdMigrationDormantStatePayload
}

export type KnotportdMigrationDormantWorktreeMeta = {
  sourceKey: string
  worktreeId: string
  meta: WorktreeMeta
}

export type KnotportdMigrationDormantWorktreeLineage = {
  sourceKey: string
  worktreeId: string
  lineage: WorktreeLineage
}

export type KnotportdMigrationDormantWorkspaceLineage = {
  sourceKey: string
  childWorkspaceKey: string
  lineage: WorkspaceLineage
}

export type KnotportdMigrationDormantRetiredNames = {
  repoId: string
  registry: RetiredNameRegistry
}

export type KnotportdMigrationDormantRetirementNamespace = {
  sourceNamespaceKeys: string[]
  namespaceKey: string
  registry: RetiredNameRegistry
}

export type KnotportdMigrationAutomationRunHistoryRef = {
  sha256: string
  byteLength: number
}

export type KnotportdMigrationDormantStatePayload = {
  version: 1
  worktreeMeta: KnotportdMigrationDormantWorktreeMeta[]
  worktreeLineage: KnotportdMigrationDormantWorktreeLineage[]
  workspaceLineage: KnotportdMigrationDormantWorkspaceLineage[]
  sparsePresets: SparsePreset[]
  retiredWorktreeNames: KnotportdMigrationDormantRetiredNames[]
  retiredWorktreeNamespaces: KnotportdMigrationDormantRetirementNamespace[]
  workspaceSession?: WorkspaceSessionState
  terminalScrollbackSnapshots?: KnotportdMigrationTerminalScrollbackSnapshot[]
  automations?: Automation[]
  /** Inline runs, as older desktops send them; never alongside `automationRunHistory`. */
  automationRuns?: AutomationRun[]
  /** Digest of the runs sent as an `automation-run-history` blob, so history never bounds the manifest. */
  automationRunHistory?: KnotportdMigrationAutomationRunHistoryRef
  /** Client-owned durable intent projected to the destination authority. */
  clientState?: KnotportdMigrationClientStatePayload
}

export type KnotportdMigrationManifest = {
  version: KnotportdMigrationManifestVersion
  migrationId: string
  createdAt: string
  source: KnotportdMigrationManifestSource
  payload: KnotportdMigrationCatalogPayload
  /** Destination runtime identity used to re-key desktop routing after commit. */
  destinationEnvironmentId?: string
  manifestSha256: string
}

export type KnotportdMigrationImportReceipt = {
  version: KnotportdMigrationManifestVersion
  migrationId: string
  manifestSha256: string
  source: KnotportdMigrationManifestSource
  importedAt: string
  repositoryIds: string[]
  projectGroupIds: string[]
  folderWorkspaceIds: string[]
}

export type KnotportdMigrationStagedCatalog = {
  version: KnotportdMigrationManifestVersion
  manifest: KnotportdMigrationManifest
  stagedAt: string
}

export type KnotportdMigrationCatalogState =
  | {
      state: 'absent'
      migrationId: string
      manifestSha256: string
    }
  | {
      state: 'staged'
      migrationId: string
      manifestSha256: string
      stagedAt: string
      snapshotUploads?: KnotportdMigrationSnapshotUploadState[]
      /** Blobs staged so far; absent from hosts without the blob channel. */
      blobUploads?: KnotportdMigrationBlobUploadState[]
    }
  | {
      state: 'committed'
      migrationId: string
      manifestSha256: string
      receipt: KnotportdMigrationImportReceipt
    }

export type KnotportdMigrationCatalogAbortResult = KnotportdMigrationCatalogState & {
  aborted: boolean
  durableAbsent?: true
}

export type KnotportdMigrationCatalogReference = Pick<
  KnotportdMigrationManifest,
  'migrationId' | 'manifestSha256'
>

/** An abort by reference: no receipt, since an evicted one is rebuilt only from the manifest. */
export type KnotportdMigrationCatalogReferenceAbortResult = KnotportdMigrationCatalogReference & {
  state: 'absent' | 'committed'
  aborted: boolean
  durableAbsent?: true
  /** The receipt was flushed before this answer; older hosts never send it. */
  durableCommitted?: true
}

export function knotportdMigrationManifestHashInput(
  manifest: Omit<KnotportdMigrationManifest, 'manifestSha256'>
): string {
  return serializeKnotportdMigrationValue(manifest)
}

export function serializeKnotportdMigrationValue(value: unknown): string {
  return JSON.stringify(canonicalizeJsonValue(value))
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue)
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonicalizeJsonValue(entry)])
  )
}
