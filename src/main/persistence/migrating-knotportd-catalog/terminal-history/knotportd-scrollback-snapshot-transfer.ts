import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { KnotportdMigrationManifest } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import {
  decodeKnotportdMigrationSnapshotChunk,
  type KnotportdMigrationSnapshotChunkRequest,
  type KnotportdMigrationSnapshotChunkResult,
  type KnotportdMigrationSnapshotUploadState,
  type KnotportdMigrationTerminalScrollbackSnapshot
} from '../../../../shared/knotportd-migration/knotportd-migration-scrollback'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  getTerminalScrollbackSnapshotPath,
  getTerminalScrollbackSnapshotRoot,
  type TerminalScrollbackSnapshotStorage
} from '../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  appendKnotportdMigrationStagedChunk,
  ensureKnotportdMigrationDirectory,
  inspectKnotportdMigrationFinalFile,
  linkKnotportdMigrationStagedFile,
  knotportdMigrationFileMatches,
  knotportdMigrationStagedFileSize,
  knotportdMigrationStagingDirectory,
  pruneKnotportdMigrationStagingDirectories,
  removeKnotportdMigrationStagingDirectory,
  requireStagedKnotportdMigrationManifest
} from '../blob-transfer/knotportd-migration-staged-file'

/** Only the staged manifest's snapshots may receive chunks; retried ranges must match. */
export function stageKnotportdMigrationSnapshotChunk(args: {
  stagedManifest: KnotportdMigrationManifest | null
  storage: TerminalScrollbackSnapshotStorage
  request: KnotportdMigrationSnapshotChunkRequest
}): KnotportdMigrationSnapshotChunkResult {
  const manifest = requireStagedKnotportdMigrationManifest(
    args.stagedManifest,
    args.request,
    'knotportd_migration_snapshot_catalog_not_staged'
  )
  const descriptor = requireDescriptor(manifest, args.request.ref)
  const bytes = decodeKnotportdMigrationSnapshotChunk(args.request.bytesBase64)
  ensureKnotportdMigrationDirectory(stagingDirectory(args.storage, manifest))
  const acknowledgedOffset = appendKnotportdMigrationStagedChunk({
    channel: 'snapshot',
    path: stagedSnapshotPath(args.storage, manifest, descriptor),
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    ref: args.request.ref,
    acknowledgedOffset
  }
}

export function inspectKnotportdMigrationSnapshotUploads(
  manifest: KnotportdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): KnotportdMigrationSnapshotUploadState[] | undefined {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  if (snapshots.length === 0) {
    return undefined
  }
  return snapshots.map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectFinalSnapshot(storage, descriptor) === 'matching'
        ? descriptor.byteLength
        : knotportdMigrationStagedFileSize(
            stagedSnapshotPath(storage, manifest, descriptor),
            descriptor.byteLength
          )
  }))
}

export function assertKnotportdMigrationSnapshotsReady(
  manifest: KnotportdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  for (const upload of inspectKnotportdMigrationSnapshotUploads(manifest, storage) ?? []) {
    const finalStatus = inspectFinalSnapshot(storage, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`knotportd_migration_snapshot_destination_conflict:${upload.ref}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`knotportd_migration_snapshot_incomplete:${upload.ref}`)
    }
    const path =
      finalStatus === 'matching'
        ? getTerminalScrollbackSnapshotPath(upload.ref, storage)
        : stagedSnapshotPath(storage, manifest, upload)
    if (!path || !knotportdMigrationFileMatches(path, upload)) {
      throw new Error(`knotportd_migration_snapshot_digest_mismatch:${upload.ref}`)
    }
  }
}

export function commitKnotportdMigrationSnapshots(
  manifest: KnotportdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  assertKnotportdMigrationSnapshotsReady(manifest, storage)
  const root = getTerminalScrollbackSnapshotRoot(storage)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (const descriptor of snapshots) {
    const finalPath = getTerminalScrollbackSnapshotPath(descriptor.ref, storage)
    if (!finalPath) {
      throw new Error('knotportd_migration_snapshot_ref_invalid')
    }
    linkKnotportdMigrationStagedFile({
      stagedPath: stagedSnapshotPath(storage, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `knotportd_migration_snapshot_destination_conflict:${descriptor.ref}`
    })
  }
  syncDirectoryDurablySync(root)
  removeKnotportdMigrationStagingDirectory(root, manifest)
}

export function abortKnotportdMigrationSnapshots(
  manifest: KnotportdMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  removeKnotportdMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

export function pruneKnotportdMigrationSnapshotStaging(
  stagedManifests: readonly KnotportdMigrationManifest[],
  storage: TerminalScrollbackSnapshotStorage
): void {
  pruneKnotportdMigrationStagingDirectories(
    getTerminalScrollbackSnapshotRoot(storage),
    stagedManifests
  )
}

function requireDescriptor(
  manifest: KnotportdMigrationManifest,
  ref: string
): KnotportdMigrationTerminalScrollbackSnapshot {
  const descriptor = manifest.payload.dormantState?.terminalScrollbackSnapshots?.find(
    (entry) => entry.ref === ref
  )
  if (!descriptor) {
    throw new Error('knotportd_migration_snapshot_unknown')
  }
  return descriptor
}

function inspectFinalSnapshot(
  storage: TerminalScrollbackSnapshotStorage,
  descriptor: KnotportdMigrationTerminalScrollbackSnapshot
): 'absent' | 'matching' | 'conflict' {
  return inspectKnotportdMigrationFinalFile(
    getTerminalScrollbackSnapshotPath(descriptor.ref, storage),
    descriptor
  )
}

function stagingDirectory(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: KnotportdMigrationManifest
): string {
  return knotportdMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

function stagedSnapshotPath(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: KnotportdMigrationManifest,
  descriptor: KnotportdMigrationTerminalScrollbackSnapshot
): string {
  return join(stagingDirectory(storage, manifest), `${descriptor.ref}.${descriptor.sha256}.part`)
}
