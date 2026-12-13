// Commit receipts remain authoritative indefinitely; abandoned stages expire.
import { MAX_KNOTPORTD_MIGRATION_IMPORT_RECEIPTS } from '../../../../shared/knotportd-migration/knotportd-migration-manifest-validation'
import type {
  KnotportdMigrationImportReceipt,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { MAX_KNOTPORTD_MIGRATION_EVICTED_RECEIPTS } from '../../../../shared/knotportd-migration/knotportd-migration-evicted-receipts'
import type { PersistedState } from '../../../../shared/knotport-profiles/persisted-state-types'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  knotportdMigrationStagingKey,
  type KnotportdMigrationRequestIdentity
} from '../blob-transfer/knotportd-migration-staged-file'

// Allow a week for clients that went offline mid-move.
export const KNOTPORTD_MIGRATION_STAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function findKnotportdMigrationImportReceipt(
  state: PersistedState,
  manifest: KnotportdMigrationManifest
): KnotportdMigrationImportReceipt | undefined {
  const receipt = state.knotportdMigrationImportReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  if (receipt) {
    return receipt
  }
  const evicted = state.knotportdMigrationEvictedReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  // Rebuild the remaining receipt fields from the manifest.
  return evicted
    ? {
        version: manifest.version,
        migrationId: evicted.migrationId,
        manifestSha256: evicted.manifestSha256,
        source: structuredClone(manifest.source),
        importedAt: evicted.importedAt,
        repositoryIds: manifest.payload.repositories.map((repo) => repo.id),
        projectGroupIds: manifest.payload.projectGroups.map((group) => group.id),
        folderWorkspaceIds: manifest.payload.folderWorkspaces.map((workspace) => workspace.id)
      }
    : undefined
}

/** Compact evicted receipts without losing proof of commit. */
export function recordKnotportdMigrationImportReceipt(
  state: PersistedState,
  receipt: KnotportdMigrationImportReceipt
): void {
  const receipts = [...(state.knotportdMigrationImportReceipts ?? []), receipt]
  const overflow = receipts.length - MAX_KNOTPORTD_MIGRATION_IMPORT_RECEIPTS
  if (overflow > 0) {
    state.knotportdMigrationEvictedReceipts = [
      ...(state.knotportdMigrationEvictedReceipts ?? []),
      ...receipts.slice(0, overflow).map(({ migrationId, manifestSha256, importedAt }) => ({
        migrationId,
        manifestSha256,
        importedAt
      }))
    ].slice(-MAX_KNOTPORTD_MIGRATION_EVICTED_RECEIPTS)
  }
  state.knotportdMigrationImportReceipts = receipts.slice(-MAX_KNOTPORTD_MIGRATION_IMPORT_RECEIPTS)
}

export function isLiveKnotportdMigrationStage(stagedAt: string, now: number): boolean {
  return now - Date.parse(stagedAt) < KNOTPORTD_MIGRATION_STAGE_TTL_MS
}

export function expireKnotportdMigrationStages(state: PersistedState, now: number): boolean {
  const staged = state.knotportdMigrationStagedCatalogs ?? []
  const live = staged.filter((entry) => isLiveKnotportdMigrationStage(entry.stagedAt, now))
  if (live.length === staged.length) {
    return false
  }
  state.knotportdMigrationStagedCatalogs = live
  return true
}

export type KnotportdMigrationCommitGenerationRuntime = Pick<
  StoreRuntimeState,
  'writeGeneration' | 'lastDurableWriteGeneration' | 'knotportdMigrationCommitWriteGenerations'
>

/** Call right after the commit's `scheduleSave`; `generationBefore` is read just before it. */
export function recordKnotportdMigrationCommitWriteGeneration(
  runtime: KnotportdMigrationCommitGenerationRuntime,
  migration: KnotportdMigrationRequestIdentity,
  generationBefore: number
): void {
  // Suppressed saves never advance generation; only a disk-loaded receipt can prove durability.
  runtime.knotportdMigrationCommitWriteGenerations.set(
    knotportdMigrationStagingKey(migration),
    runtime.writeGeneration > generationBefore ? runtime.writeGeneration : Number.POSITIVE_INFINITY
  )
}

/** Require disk durability before consuming blobs a restart might need to retry. */
export function isKnotportdMigrationCommitDurable(
  runtime: KnotportdMigrationCommitGenerationRuntime,
  migration: KnotportdMigrationRequestIdentity
): boolean {
  const key = knotportdMigrationStagingKey(migration)
  const required = runtime.knotportdMigrationCommitWriteGenerations.get(key)
  if (required === undefined) {
    return true
  }
  if (runtime.lastDurableWriteGeneration < required) {
    return false
  }
  runtime.knotportdMigrationCommitWriteGenerations.delete(key)
  return true
}
