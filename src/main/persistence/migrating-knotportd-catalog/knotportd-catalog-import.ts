import { MAX_KNOTPORTD_MIGRATION_STAGED_CATALOGS } from '../../../shared/knotportd-migration/knotportd-migration-staged-catalog-validation'
import { KNOTPORTD_CATALOG_COMMIT_DOMAINS } from './catalog-commit/knotportd-catalog-commit-domains'
import { KNOTPORTD_MIGRATION_MANIFEST_VERSION } from '../../../shared/knotportd-migration/knotportd-migration-manifest-validation'
import type {
  KnotportdMigrationCatalogAbortResult,
  KnotportdMigrationCatalogReference,
  KnotportdMigrationCatalogReferenceAbortResult,
  KnotportdMigrationCatalogState,
  KnotportdMigrationImportReceipt,
  KnotportdMigrationManifest
} from '../../../shared/knotportd-migration/knotportd-migration-manifest'
import type {
  KnotportdMigrationSnapshotChunkRequest,
  KnotportdMigrationSnapshotChunkResult
} from '../../../shared/knotportd-migration/knotportd-migration-scrollback'
import type {
  KnotportdMigrationBlobChunkRequest,
  KnotportdMigrationBlobChunkResult,
  KnotportdMigrationBlobDescriptor
} from '../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type { RepoLifecycleOperations } from '../loading-store/project-catalog/repo-lifecycle-operations'
import type { StoreRuntimeState } from '../loading-store/store-runtime-state'

import { scheduleSave } from '../loading-store/profile-writing/write-scheduling'
import type { WriteSchedulingOperations } from '../loading-store/profile-writing/write-scheduling'
import {
  applyPreparedKnotportdMigrationCatalog,
  assertSameKnotportdMigrationManifest,
  prepareKnotportdMigrationCatalog,
  type PreparedKnotportdMigrationCatalog
} from './catalog-commit/knotportd-catalog-records'
import {
  expireKnotportdMigrationStages,
  findKnotportdMigrationImportReceipt,
  isLiveKnotportdMigrationStage,
  recordKnotportdMigrationCommitWriteGeneration,
  recordKnotportdMigrationImportReceipt,
  type KnotportdMigrationCommitGenerationRuntime
} from './catalog-commit/knotportd-catalog-receipt-ledger'
import {
  abortKnotportdMigrationSnapshots,
  assertKnotportdMigrationSnapshotsReady,
  commitKnotportdMigrationSnapshots,
  inspectKnotportdMigrationSnapshotUploads,
  pruneKnotportdMigrationSnapshotStaging,
  stageKnotportdMigrationSnapshotChunk
} from './terminal-history/knotportd-scrollback-snapshot-transfer'
import {
  abortKnotportdMigrationBlobs,
  assertKnotportdMigrationBlobSetMatches,
  assertKnotportdMigrationBlobsReady,
  commitKnotportdMigrationBlobs,
  inspectKnotportdMigrationBlobUploads,
  pruneKnotportdMigrationBlobStaging,
  stageKnotportdMigrationBlobChunk
} from './blob-transfer/knotportd-migration-blob-staging'
import { withStagedAutomationRunHistory } from './catalog-commit/knotportd-staged-automation-run-history'
import { assertKnotportdMigrationBlobContentsValid } from './blob-transfer/knotportd-migration-blob-installers'
import {
  abortKnotportdMigrationCatalogByReference,
  committedMigrations,
  stagedManifests
} from './catalog-commit/knotportd-catalog-reference-abort'
import {
  assertCommittedReceipt,
  absentCatalogState,
  committedCatalogState
} from './knotportd-catalog-state-records'

type KnotportdCatalogImportRuntime = KnotportdMigrationCommitGenerationRuntime &
  Pick<
    StoreRuntimeState,
    'state' | 'terminalScrollbackSnapshotStorage' | 'knotportdMigrationBlobRoot'
  >

const knotportdCatalogImportContext = Symbol('KnotportdCatalogImportPersistence')
type KnotportdCatalogImportContext = {
  runtime: KnotportdCatalogImportRuntime
  repos: RepoLifecycleOperations
  scheduling: WriteSchedulingOperations
}

// Manifests arrive parsed; the RPC boundary verified the digest over the bytes as sent.

export class KnotportdCatalogImportPersistence {
  readonly [knotportdCatalogImportContext]: KnotportdCatalogImportContext

  constructor(
    runtime: KnotportdCatalogImportRuntime,
    repos: RepoLifecycleOperations,
    scheduling: WriteSchedulingOperations
  ) {
    this[knotportdCatalogImportContext] = { runtime, repos, scheduling }
  }

  stageKnotportdMigrationCatalog(
    manifest: KnotportdMigrationManifest,
    options: { now?: () => Date } = {}
  ): KnotportdMigrationCatalogState {
    const context = this[knotportdCatalogImportContext]
    const now = options.now ?? (() => new Date())
    if (expireKnotportdMigrationStages(context.runtime.state, now().getTime())) {
      scheduleSave(context.scheduling, ['knotportdMigrationStagedCatalogs'])
    }
    pruneKnotportdMigrationSnapshotStaging(
      stagedManifests(context.runtime.state),
      context.runtime.terminalScrollbackSnapshotStorage
    )
    pruneKnotportdMigrationBlobStaging(
      stagedManifests(context.runtime.state),
      committedMigrations(context.runtime.state),
      context.runtime.knotportdMigrationBlobRoot
    )
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    prepareKnotportdMigrationCatalog(manifest, context.runtime.state)
    if (current.state === 'staged') {
      return current
    }
    const staged = context.runtime.state.knotportdMigrationStagedCatalogs ?? []
    if (staged.length >= MAX_KNOTPORTD_MIGRATION_STAGED_CATALOGS) {
      throw new Error('knotportd_migration_staging_capacity_exceeded')
    }
    const stagedAt = now().toISOString()
    context.runtime.state.knotportdMigrationStagedCatalogs = [
      ...staged,
      {
        version: KNOTPORTD_MIGRATION_MANIFEST_VERSION,
        manifest: structuredClone(manifest),
        stagedAt
      }
    ]
    scheduleSave(context.scheduling, ['knotportdMigrationStagedCatalogs'])
    return stagedCatalogState(manifest, stagedAt, context.runtime)
  }

  stageKnotportdMigrationSnapshotChunk(
    request: KnotportdMigrationSnapshotChunkRequest
  ): KnotportdMigrationSnapshotChunkResult {
    const context = this[knotportdCatalogImportContext]
    return stageKnotportdMigrationSnapshotChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      storage: context.runtime.terminalScrollbackSnapshotStorage,
      request
    })
  }

  stageKnotportdMigrationBlobChunk(
    request: KnotportdMigrationBlobChunkRequest
  ): KnotportdMigrationBlobChunkResult {
    const context = this[knotportdCatalogImportContext]
    return stageKnotportdMigrationBlobChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      root: context.runtime.knotportdMigrationBlobRoot,
      request
    })
  }

  /** Omitted expectedBlobs preserves older senders' commit behavior. */
  commitStagedKnotportdMigrationCatalog(
    manifest: KnotportdMigrationManifest,
    options: { now?: () => Date; expectedBlobs?: readonly KnotportdMigrationBlobDescriptor[] } = {}
  ): KnotportdMigrationCatalogState {
    const context = this[knotportdCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    if (current.state !== 'staged') {
      throw new Error('knotportd_migration_catalog_not_staged')
    }
    const blobRoot = context.runtime.knotportdMigrationBlobRoot
    assertKnotportdMigrationSnapshotsReady(
      manifest,
      context.runtime.terminalScrollbackSnapshotStorage
    )
    if (options.expectedBlobs) {
      assertKnotportdMigrationBlobSetMatches(manifest, blobRoot, options.expectedBlobs)
    }
    assertKnotportdMigrationBlobsReady(manifest, blobRoot)
    assertKnotportdMigrationBlobContentsValid(manifest, blobRoot)
    const prepared = prepareKnotportdMigrationCatalog(
      withStagedAutomationRunHistory(manifest, blobRoot),
      context.runtime.state
    )
    commitKnotportdMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    commitKnotportdMigrationBlobs(manifest, blobRoot)
    const receipt = commitPreparedCatalog(context, manifest, prepared, options.now)
    const generationBefore = context.runtime.writeGeneration
    scheduleSave(context.scheduling, KNOTPORTD_CATALOG_COMMIT_DOMAINS)
    recordKnotportdMigrationCommitWriteGeneration(context.runtime, manifest, generationBefore)
    return committedCatalogState(receipt)
  }

  abortStagedKnotportdMigrationCatalog(
    manifest: KnotportdMigrationManifest
  ): KnotportdMigrationCatalogAbortResult {
    const context = this[knotportdCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed' || current.state === 'absent') {
      return { ...current, aborted: false }
    }
    // Staged rows are dormant and unreferenced outside this stage.
    context.runtime.state.knotportdMigrationStagedCatalogs = (
      context.runtime.state.knotportdMigrationStagedCatalogs ?? []
    ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
    abortKnotportdMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    abortKnotportdMigrationBlobs(manifest, context.runtime.knotportdMigrationBlobRoot)
    scheduleSave(context.scheduling, ['knotportdMigrationStagedCatalogs'])
    return { ...absentCatalogState(manifest), aborted: true }
  }

  /** Use the stored manifest when the source cannot send one. */
  abortStagedKnotportdMigrationCatalogByReference(
    reference: KnotportdMigrationCatalogReference
  ): KnotportdMigrationCatalogReferenceAbortResult {
    return abortKnotportdMigrationCatalogByReference(
      this[knotportdCatalogImportContext].runtime.state,
      reference,
      (manifest) => this.abortStagedKnotportdMigrationCatalog(manifest)
    )
  }

  getKnotportdMigrationCatalogState(
    manifest: KnotportdMigrationManifest
  ): KnotportdMigrationCatalogState {
    const context = this[knotportdCatalogImportContext]
    return migrationCatalogState(context.runtime, manifest)
  }

  hasStagedKnotportdMigrationCatalog(now: number = Date.now()): boolean {
    return (
      this[knotportdCatalogImportContext].runtime.state.knotportdMigrationStagedCatalogs ?? []
    ).some((entry) => isLiveKnotportdMigrationStage(entry.stagedAt, now))
  }
}

function commitPreparedCatalog(
  context: KnotportdCatalogImportContext,
  manifest: KnotportdMigrationManifest,
  prepared: PreparedKnotportdMigrationCatalog,
  now?: () => Date
): KnotportdMigrationImportReceipt {
  applyPreparedKnotportdMigrationCatalog(prepared, context.runtime.state, context.repos)
  const receipt: KnotportdMigrationImportReceipt = {
    version: KNOTPORTD_MIGRATION_MANIFEST_VERSION,
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    source: structuredClone(manifest.source),
    importedAt: (now ?? (() => new Date()))().toISOString(),
    repositoryIds: prepared.repositories.map((repo) => repo.id),
    projectGroupIds: prepared.projectGroups.map((group) => group.id),
    folderWorkspaceIds: prepared.folderWorkspaces.map((workspace) => workspace.id)
  }
  context.runtime.state.knotportdMigrationStagedCatalogs = (
    context.runtime.state.knotportdMigrationStagedCatalogs ?? []
  ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
  recordKnotportdMigrationImportReceipt(context.runtime.state, receipt)
  return receipt
}

function migrationCatalogState(
  runtime: KnotportdCatalogImportRuntime,
  manifest: KnotportdMigrationManifest
): KnotportdMigrationCatalogState {
  const { state } = runtime
  const receipt = findKnotportdMigrationImportReceipt(state, manifest)
  if (receipt) {
    assertCommittedReceipt(receipt, manifest)
    return committedCatalogState(receipt)
  }
  const staged = state.knotportdMigrationStagedCatalogs?.find(
    (entry) => entry.manifest.migrationId === manifest.migrationId
  )
  if (!staged) {
    return absentCatalogState(manifest)
  }
  assertSameKnotportdMigrationManifest(staged.manifest, manifest)
  return stagedCatalogState(manifest, staged.stagedAt, runtime)
}

function stagedCatalogState(
  manifest: KnotportdMigrationManifest,
  stagedAt: string,
  runtime: KnotportdCatalogImportRuntime
): KnotportdMigrationCatalogState {
  const snapshotUploads = inspectKnotportdMigrationSnapshotUploads(
    manifest,
    runtime.terminalScrollbackSnapshotStorage
  )
  // Omit absent uploads to preserve older hosts' response shape.
  const blobUploads = inspectKnotportdMigrationBlobUploads(
    manifest,
    runtime.knotportdMigrationBlobRoot
  )
  return {
    state: 'staged',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    stagedAt,
    ...(snapshotUploads ? { snapshotUploads } : {}),
    ...(blobUploads ? { blobUploads } : {})
  }
}
