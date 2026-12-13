// The manifest omits blobs; descriptor filenames make staged uploads resumable after restart.
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  KNOTPORTD_MIGRATION_BLOB_KINDS,
  assertKnotportdMigrationBlobSet,
  decodeKnotportdMigrationBlobChunk,
  knotportdMigrationBlobIdentity,
  parseKnotportdMigrationBlobDescriptor,
  sameKnotportdMigrationBlob,
  type KnotportdMigrationBlobChunkRequest,
  type KnotportdMigrationBlobChunkResult,
  type KnotportdMigrationBlobDescriptor,
  type KnotportdMigrationBlobKind,
  type KnotportdMigrationBlobUploadState
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type { KnotportdMigrationManifest } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  appendKnotportdMigrationStagedChunk,
  ensureKnotportdMigrationDirectory,
  inspectKnotportdMigrationFinalFile,
  linkKnotportdMigrationStagedFile,
  knotportdMigrationFileMatches,
  knotportdMigrationStagedFileSize,
  knotportdMigrationStagingDirectory,
  pruneKnotportdMigrationKeyedDirectories,
  pruneKnotportdMigrationStagingDirectories,
  removeKnotportdMigrationStagingDirectory,
  requireStagedKnotportdMigrationManifest,
  type KnotportdMigrationRequestIdentity
} from './knotportd-migration-staged-file'
import {
  RECEIVED_DIRECTORY,
  type KnotportdMigrationBlobName,
  type ReceivedBlobPathResolver,
  receivedBlobsDirectory,
  stagedBlobPath
} from './knotportd-migration-blob-paths'
const STAGED_BLOB_NAME = /^([^.]+)\.([a-f0-9]{64})\.([1-9][0-9]*)\.part$/

const receivedDirectoryPath: ReceivedBlobPathResolver = (root, manifest, descriptor) =>
  join(receivedBlobsDirectory(root, manifest), descriptor.blobKind, descriptor.key)

const RECEIVED_BLOB_DESTINATIONS: Record<KnotportdMigrationBlobKind, ReceivedBlobPathResolver> = {
  'terminal-restore-hints': receivedDirectoryPath,
  'shell-history': receivedDirectoryPath,
  'agent-session-records': receivedDirectoryPath,
  'terminal-history': receivedDirectoryPath,
  'automation-run-history': receivedDirectoryPath
}

export function getKnotportdMigrationReceivedBlobPath(
  root: string,
  manifest: KnotportdMigrationRequestIdentity,
  descriptor: KnotportdMigrationBlobName
): string {
  return RECEIVED_BLOB_DESTINATIONS[descriptor.blobKind](root, manifest, descriptor)
}

export function listKnotportdMigrationReceivedBlobNames(
  root: string,
  manifest: KnotportdMigrationRequestIdentity,
  blobKind: KnotportdMigrationBlobKind
): string[] {
  return readDirectory(join(receivedBlobsDirectory(root, manifest), blobKind))
}

export type KnotportdMigrationBlobChunkStaging = {
  stagedManifest: KnotportdMigrationManifest | null
  root: string
  request: KnotportdMigrationBlobChunkRequest
}

export function stageKnotportdMigrationBlobChunk(
  args: KnotportdMigrationBlobChunkStaging
): KnotportdMigrationBlobChunkResult {
  const manifest = requireStagedKnotportdMigrationManifest(
    args.stagedManifest,
    args.request,
    'knotportd_migration_blob_catalog_not_staged'
  )
  const descriptor = parseKnotportdMigrationBlobDescriptor(args.request.blob)
  const bytes = decodeKnotportdMigrationBlobChunk(args.request.bytesBase64)
  const staged = stagedBlobDescriptors(args.root, manifest)
  const existing = staged.find(
    (entry) => knotportdMigrationBlobIdentity(entry) === knotportdMigrationBlobIdentity(descriptor)
  )
  if (existing && !sameKnotportdMigrationBlob(existing, descriptor)) {
    // Replacing staged bytes requires abort and restage.
    throw new Error(`knotportd_migration_blob_descriptor_conflict:${descriptor.blobKind}`)
  }
  if (!existing) {
    assertKnotportdMigrationBlobSet([...staged, descriptor])
  }
  const path = stagedBlobPath(args.root, manifest, descriptor)
  ensureKnotportdMigrationDirectory(dirname(path))
  const receivedBytes = appendKnotportdMigrationStagedChunk({
    channel: 'blob',
    path,
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    blobKind: descriptor.blobKind,
    key: descriptor.key,
    receivedBytes
  }
}

export function inspectKnotportdMigrationBlobUploads(
  manifest: KnotportdMigrationManifest,
  root: string
): KnotportdMigrationBlobUploadState[] | undefined {
  const uploads = stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectReceivedBlob(root, manifest, descriptor) === 'matching'
        ? descriptor.byteLength
        : knotportdMigrationStagedFileSize(
            stagedBlobPath(root, manifest, descriptor),
            descriptor.byteLength
          )
  }))
  return uploads.length > 0 ? uploads : undefined
}

export function assertKnotportdMigrationBlobsReady(
  manifest: KnotportdMigrationManifest,
  root: string
): void {
  for (const upload of inspectKnotportdMigrationBlobUploads(manifest, root) ?? []) {
    const label = `${upload.blobKind}:${upload.key}`
    const finalStatus = inspectReceivedBlob(root, manifest, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`knotportd_migration_blob_destination_conflict:${label}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`knotportd_migration_blob_incomplete:${label}`)
    }
    if (
      finalStatus !== 'matching' &&
      !knotportdMigrationFileMatches(stagedBlobPath(root, manifest, upload), upload)
    ) {
      throw new Error(`knotportd_migration_blob_digest_mismatch:${label}`)
    }
  }
}

/** Verified staged files; call after assertKnotportdMigrationBlobsReady in the same synchronous turn. */
export function stagedKnotportdMigrationBlobFiles(
  manifest: KnotportdMigrationManifest,
  root: string
): { descriptor: KnotportdMigrationBlobDescriptor; path: string }[] {
  return stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    descriptor,
    path: stagedBlobPath(root, manifest, descriptor)
  }))
}

/** A blob's verified bytes, staged or already moved to received by an earlier commit attempt. */
export function readKnotportdMigrationBlob(
  manifest: KnotportdMigrationManifest,
  root: string,
  descriptor: KnotportdMigrationBlobDescriptor
): Buffer {
  for (const path of [
    stagedBlobPath(root, manifest, descriptor),
    getKnotportdMigrationReceivedBlobPath(root, manifest, descriptor)
  ]) {
    if (knotportdMigrationFileMatches(path, descriptor)) {
      return readFileSync(path)
    }
  }
  throw new Error(`knotportd_migration_blob_incomplete:${descriptor.blobKind}:${descriptor.key}`)
}

/** Reject missing or extra blobs, including leftovers from another capture. */
export function assertKnotportdMigrationBlobSetMatches(
  manifest: KnotportdMigrationManifest,
  root: string,
  expected: readonly KnotportdMigrationBlobDescriptor[]
): void {
  assertKnotportdMigrationBlobSet(expected)
  const wanted = new Map(expected.map((entry) => [knotportdMigrationBlobIdentity(entry), entry]))
  const staged = stagedBlobDescriptors(root, manifest)
  const stagedIds = new Set(staged.map(knotportdMigrationBlobIdentity))
  for (const descriptor of staged) {
    const match = wanted.get(knotportdMigrationBlobIdentity(descriptor))
    if (!match || !sameKnotportdMigrationBlob(match, descriptor)) {
      throw blobSetMismatch(descriptor)
    }
  }
  for (const identity of receivedBlobIdentities(root, manifest)) {
    if (!wanted.has(identity)) {
      throw new Error('knotportd_migration_blob_set_mismatch')
    }
  }
  for (const descriptor of expected) {
    // Previous commit attempts may have moved these bytes to received.
    if (
      !stagedIds.has(knotportdMigrationBlobIdentity(descriptor)) &&
      inspectReceivedBlob(root, manifest, descriptor) !== 'matching'
    ) {
      throw blobSetMismatch(descriptor)
    }
  }
}

/** Call assertKnotportdMigrationBlobsReady in the same synchronous turn so no chunk can change verified bytes. */
export function commitKnotportdMigrationBlobs(
  manifest: KnotportdMigrationManifest,
  root: string
): void {
  const directories = new Set<string>()
  for (const descriptor of stagedBlobDescriptors(root, manifest)) {
    const finalPath = getKnotportdMigrationReceivedBlobPath(root, manifest, descriptor)
    ensureKnotportdMigrationDirectory(dirname(finalPath))
    linkKnotportdMigrationStagedFile({
      stagedPath: stagedBlobPath(root, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `knotportd_migration_blob_destination_conflict:${descriptor.blobKind}:${descriptor.key}`
    })
    directories.add(dirname(finalPath))
  }
  for (const directory of directories) {
    syncDirectoryDurablySync(directory)
  }
  removeKnotportdMigrationStagingDirectory(root, manifest)
}

/** Also remove blobs moved by a commit that never landed. */
export function abortKnotportdMigrationBlobs(
  manifest: KnotportdMigrationManifest,
  root: string
): void {
  removeKnotportdMigrationStagingDirectory(root, manifest)
  rmSync(receivedBlobsDirectory(root, manifest), { recursive: true, force: true })
}

export function pruneKnotportdMigrationBlobStaging(
  stagedManifests: readonly KnotportdMigrationManifest[],
  committedMigrations: readonly KnotportdMigrationRequestIdentity[],
  root: string
): void {
  pruneKnotportdMigrationStagingDirectories(root, stagedManifests)
  pruneKnotportdMigrationKeyedDirectories(join(root, RECEIVED_DIRECTORY), [
    ...stagedManifests,
    ...committedMigrations
  ])
}

function blobSetMismatch(descriptor: KnotportdMigrationBlobDescriptor): Error {
  return new Error(`knotportd_migration_blob_set_mismatch:${descriptor.blobKind}:${descriptor.key}`)
}

function receivedBlobIdentities(root: string, manifest: KnotportdMigrationManifest): string[] {
  const received = receivedBlobsDirectory(root, manifest)
  return KNOTPORTD_MIGRATION_BLOB_KINDS.flatMap((blobKind) =>
    readDirectory(join(received, blobKind)).map((key) =>
      knotportdMigrationBlobIdentity({ blobKind, key })
    )
  )
}

function stagedBlobDescriptors(
  root: string,
  manifest: KnotportdMigrationManifest
): KnotportdMigrationBlobDescriptor[] {
  const staging = knotportdMigrationStagingDirectory(root, manifest)
  const descriptors: KnotportdMigrationBlobDescriptor[] = []
  for (const blobKind of KNOTPORTD_MIGRATION_BLOB_KINDS) {
    for (const name of readDirectory(join(staging, blobKind))) {
      const match = STAGED_BLOB_NAME.exec(name)
      if (!match) {
        continue
      }
      try {
        descriptors.push(
          parseKnotportdMigrationBlobDescriptor({
            blobKind,
            key: match[1],
            sha256: match[2],
            byteLength: Number(match[3])
          })
        )
      } catch {
        // Foreign names cannot belong to the staged set.
      }
    }
  }
  return descriptors
}

function readDirectory(path: string): string[] {
  try {
    return readdirSync(path).sort()
  } catch {
    return []
  }
}

function inspectReceivedBlob(
  root: string,
  manifest: KnotportdMigrationManifest,
  descriptor: KnotportdMigrationBlobDescriptor
): 'absent' | 'matching' | 'conflict' {
  return inspectKnotportdMigrationFinalFile(
    getKnotportdMigrationReceivedBlobPath(root, manifest, descriptor),
    descriptor
  )
}
