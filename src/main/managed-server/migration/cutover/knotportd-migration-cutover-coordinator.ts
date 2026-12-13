/** Keep source authority until durable destination commit. Verify the fenced export before stage/commit; resolve lost replies by catalog reads and persist journal transitions before returning. Never release a committed destination. */
import type {
  KnotportdMigrationCatalogAbortResult,
  KnotportdMigrationCatalogReference,
  KnotportdMigrationCatalogReferenceAbortResult,
  KnotportdMigrationCatalogState,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import type {
  KnotportdMigrationSnapshotChunkRequest,
  KnotportdMigrationSnapshotChunkResult
} from '../../../../shared/knotportd-migration/knotportd-migration-scrollback'
import type {
  KnotportdMigrationBlobChunkRequest,
  KnotportdMigrationBlobChunkResult
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type {
  KnotportdMigrationSourceCutover,
  KnotportdMigrationSourceCutoverPhase
} from '../../../../shared/knotportd-migration/knotportd-migration-source-cutover'
import { resolveDurableKnotportdCatalogMutation } from './knotportd-catalog-durable-mutation'
import { KNOTPORTD_MIGRATION_DESTINATION_UNSUPPORTED } from '../catalog/knotportd-migration-request'
import { knotportdMigrationRequestFits } from '../catalog/knotportd-migration-request-budget'
import { computeKnotportdMigrationManifestSha256 } from '../../../knotportd/migration/knotportd-migration-manifest-digest'
import {
  listKnotportdMigrationSourceCutovers,
  writeKnotportdMigrationSourceCutover
} from '../../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import type { KnotportdMigrationSourceCutoverPort } from './knotportd-migration-source'
import {
  transferKnotportdMigrationSnapshots,
  type KnotportdMigrationSnapshotSource
} from '../transfers/knotportd-migration-snapshot-coordinator'
import {
  exportedKnotportdMigrationBlobSource,
  transferKnotportdMigrationBlobs
} from '../transfers/knotportd-migration-blob-coordinator'
import type { KnotportdMigrationExportedBlob } from '../../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-migration-manifest-export'
import type { KnotportdMigrationPreflightStore } from '../../../ssh/targets/ssh-target-knotportd-preflight'
import { sshRelayMigrationCutoverPort } from '../../../ssh/migration-source/knotportd-migration-ssh-relay-source'
import type { SshTargetKnotportdClaims } from '../../../ssh/targets/ssh-target-knotportd-claims'

export type KnotportdMigrationDestinationCatalog = {
  readState: (manifest: KnotportdMigrationManifest) => Promise<KnotportdMigrationCatalogState>
  stage: (manifest: KnotportdMigrationManifest) => Promise<KnotportdMigrationCatalogState>
  commit: (manifest: KnotportdMigrationManifest) => Promise<KnotportdMigrationCatalogState>
  abort: (manifest: KnotportdMigrationManifest) => Promise<KnotportdMigrationCatalogAbortResult>
  /** Use identity-only abort when the journal's full manifest cannot fit a request. */
  abortByReference: (
    manifest: KnotportdMigrationCatalogReference
  ) => Promise<KnotportdMigrationCatalogReferenceAbortResult>
  stageChunk: (
    request: KnotportdMigrationSnapshotChunkRequest
  ) => Promise<KnotportdMigrationSnapshotChunkResult>
  /** Read fresh before blobs are sent: each blob kind needs its own capability. */
  readCapabilities: () => Promise<readonly string[]>
  stageBlobChunk: (
    request: KnotportdMigrationBlobChunkRequest
  ) => Promise<KnotportdMigrationBlobChunkResult>
}

export type KnotportdMigrationCutoverContext = {
  userDataPath: string
  store: KnotportdMigrationPreflightStore & KnotportdMigrationSnapshotSource
  claims: SshTargetKnotportdClaims
  destination: KnotportdMigrationDestinationCatalog
  /** Rebuild copied stores for each check so concurrent edits remain visible. */
  freshSource?: () => KnotportdMigrationPreflightStore
  /** The fenced source; defaults to the relay-era SSH target the journal names. */
  source?: KnotportdMigrationSourceCutoverPort
  now?: () => Date
}

function cutoverSource(
  context: KnotportdMigrationCutoverContext
): KnotportdMigrationSourceCutoverPort {
  return context.source ?? sshRelayMigrationCutoverPort(context)
}

export async function stageKnotportdMigrationDestination(
  context: KnotportdMigrationCutoverContext,
  migrationId: string
): Promise<KnotportdMigrationSourceCutover> {
  let cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return cutover
  }
  const blobs = assertSourceUnchanged(context, cutover)
  const { destination } = context
  const read = await destination.readState(cutover.manifest)
  const state =
    read.state === 'committed'
      ? await confirmDurableCommit(destination, cutover.manifest)
      : await resolveDurableKnotportdCatalogMutation(
          () => destination.stage(cutover.manifest),
          () => destination.readState(cutover.manifest),
          (observed) => observed.state !== 'absent'
        )
  cutover = recordObservedState(context, cutover, state)
  if (state.state === 'staged') {
    await transferKnotportdMigrationSnapshots({
      source: context.store,
      manifest: cutover.manifest,
      state,
      destination: { readState: destination.readState, stageChunk: destination.stageChunk }
    })
    await transferKnotportdMigrationBlobs({
      source: exportedKnotportdMigrationBlobSource(blobs),
      manifest: cutover.manifest,
      blobs: blobs.map((blob) => blob.descriptor),
      destination: {
        readCapabilities: destination.readCapabilities,
        readState: destination.readState,
        stageChunk: destination.stageBlobChunk
      }
    })
  }
  return cutover
}

export async function commitKnotportdMigrationDestination(
  context: KnotportdMigrationCutoverContext,
  migrationId: string
): Promise<KnotportdMigrationSourceCutover> {
  const staged = await stageKnotportdMigrationDestination(context, migrationId)
  if (staged.phase !== 'destination-staged') {
    return staged
  }
  assertSourceUnchanged(context, staged)
  const { destination } = context
  // A lost commit reply may hide success; catalog read decides the next step.
  const state = await resolveDurableKnotportdCatalogMutation(
    () => destination.commit(staged.manifest),
    () => destination.readState(staged.manifest),
    (observed) => observed.state === 'committed'
  )
  if (state.state !== 'committed') {
    throw new Error(`knotportd_migration_commit_not_committed:${state.state}`)
  }
  return recordObservedState(context, staged, state)
}

export type KnotportdMigrationAbortResult =
  | { outcome: 'released'; evidence: 'catalog-absent' | 'destination-unsupported' }
  | { outcome: 'refused'; code: string; reason: string }

/** Release only on proven destination absence; default drops journal/fence, while delta moves retain the fence. */
export async function abortKnotportdMigrationCutover(
  context: KnotportdMigrationCutoverContext,
  migrationId: string,
  release: (cutover: KnotportdMigrationSourceCutover) => Promise<void> = (cutover) =>
    cutoverSource(context).releaseFence(cutover)
): Promise<KnotportdMigrationAbortResult> {
  const cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return committedRefusal()
  }
  const { destination } = context
  // Older journals can hold oversized manifests, and rolled-back builds drop unknown fields from newer manifests;
  // identity-only abort must still release them.
  if (
    !knotportdMigrationRequestFits({ manifest: cutover.manifest }) ||
    !manifestDigestMatches(cutover.manifest)
  ) {
    const aborted = await destination.abortByReference(cutover.manifest)
    if (aborted.state === 'committed') {
      return committedRefusal()
    }
    await release(cutover)
    return { outcome: 'released', evidence: 'catalog-absent' }
  }
  let state: KnotportdMigrationCatalogState
  try {
    state = await destination.readState(cutover.manifest)
  } catch (error) {
    // Unsupported proves absence only before any stage could have landed.
    if (isDestinationUnsupported(error) && cutover.phase === 'source-fenced') {
      await release(cutover)
      return { outcome: 'released', evidence: 'destination-unsupported' }
    }
    throw error
  }
  if (state.state !== 'committed') {
    state = await abortWithRecovery(destination, cutover.manifest)
  }
  if (state.state === 'committed') {
    recordObservedState(context, cutover, await confirmDurableCommit(destination, cutover.manifest))
    return committedRefusal()
  }
  if (state.state !== 'absent') {
    throw new Error(`knotportd_migration_abort_not_absent:${state.state}`)
  }
  await release(cutover)
  return { outcome: 'released', evidence: 'catalog-absent' }
}

/** Committed reads may be unflushed memory; require the idempotent commit acknowledgement to prove durability. */
export async function confirmDurableCommit(
  destination: KnotportdMigrationDestinationCatalog,
  manifest: KnotportdMigrationManifest
): Promise<KnotportdMigrationCatalogState> {
  const state = await destination.commit(manifest)
  if (state.state !== 'committed') {
    throw new Error(`knotportd_migration_commit_not_committed:${state.state}`)
  }
  return state
}

function assertSourceUnchanged(
  context: KnotportdMigrationCutoverContext,
  cutover: KnotportdMigrationSourceCutover
): KnotportdMigrationExportedBlob[] {
  return cutoverSource(context).verifyFence(cutover)
}

/** Persist observed state before returning. */
function recordObservedState(
  context: KnotportdMigrationCutoverContext,
  cutover: KnotportdMigrationSourceCutover,
  state: KnotportdMigrationCatalogState
): KnotportdMigrationSourceCutover {
  if (state.state === 'absent') {
    throw new Error('knotportd_migration_destination_catalog_absent')
  }
  if (
    state.migrationId !== cutover.migrationId ||
    state.manifestSha256 !== cutover.manifestSha256
  ) {
    throw new Error('knotportd_migration_destination_state_mismatch')
  }
  if (
    state.state === 'committed' &&
    (state.receipt.migrationId !== cutover.migrationId ||
      state.receipt.manifestSha256 !== cutover.manifestSha256)
  ) {
    throw new Error('knotportd_migration_destination_receipt_mismatch')
  }
  const phase: KnotportdMigrationSourceCutoverPhase =
    state.state === 'committed' ? 'destination-committed' : 'destination-staged'
  if (phase === cutover.phase) {
    return cutover
  }
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    // Never regress a proven commit.
    return cutover
  }
  const next: KnotportdMigrationSourceCutover = {
    ...cutover,
    phase,
    updatedAt: (context.now ?? (() => new Date()))().toISOString()
  }
  writeKnotportdMigrationSourceCutover(context.userDataPath, next)
  return next
}

/** Aborts staging; a failed abort is decided by a re-read, never assumed. */
export async function abortWithRecovery(
  destination: KnotportdMigrationDestinationCatalog,
  manifest: KnotportdMigrationManifest
): Promise<KnotportdMigrationCatalogState> {
  try {
    return await destination.abort(manifest)
  } catch (abortError) {
    try {
      const observed = await destination.readState(manifest)
      if (observed.state === 'committed') {
        return observed
      }
      if (observed.state === 'absent') {
        // Absent reads may predate flush; repeat abort to prove durable absence.
        return await destination.abort(manifest)
      }
    } catch {
      // Keep the original failure and fence while abort remains unverifiable.
    }
    throw abortError
  }
}

function requireCutover(
  userDataPath: string,
  migrationId: string
): KnotportdMigrationSourceCutover {
  const cutover = listKnotportdMigrationSourceCutovers(userDataPath).find(
    (entry) => entry.migrationId === migrationId
  )
  if (!cutover) {
    throw new Error('knotportd_migration_source_cutover_not_found')
  }
  return cutover
}

function committedRefusal(): KnotportdMigrationAbortResult {
  return {
    outcome: 'refused',
    code: 'knotportd_migration_committed_source_cannot_be_released',
    reason: 'This host’s Knotport server already holds this migration; it can only move forward.'
  }
}

function manifestDigestMatches(manifest: KnotportdMigrationManifest): boolean {
  const { manifestSha256, ...unsigned } = manifest
  return computeKnotportdMigrationManifestSha256(unsigned) === manifestSha256
}

function isDestinationUnsupported(error: unknown): boolean {
  return error instanceof Error && error.message === KNOTPORTD_MIGRATION_DESTINATION_UNSUPPORTED
}
