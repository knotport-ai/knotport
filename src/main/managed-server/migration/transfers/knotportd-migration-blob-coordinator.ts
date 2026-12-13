/** Check every blob kind against destination capabilities before uploading. Resume from staged offsets and confirm lost acknowledgements by re-reading state; never assume delivery or silently omit unsupported data. */
import {
  KNOTPORTD_MIGRATION_BLOB_CHUNK_BYTES,
  type KnotportdMigrationBlobChunkRequest,
  type KnotportdMigrationBlobChunkResult,
  type KnotportdMigrationBlobDescriptor,
  assertKnotportdMigrationBlobSet,
  findUnsupportedMigrationBlobKind,
  knotportdMigrationBlobIdentity,
  knotportdMigrationBlobKindUnsupportedBlocker,
  sameKnotportdMigrationBlob
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import type {
  KnotportdMigrationCatalogState,
  KnotportdMigrationManifest
} from '../../../../shared/knotportd-migration/knotportd-migration-manifest'

export type KnotportdMigrationBlobSource = {
  /** Return the descriptor's exact hashed bytes at offset, up to maxBytes. */
  readChunk: (
    descriptor: KnotportdMigrationBlobDescriptor,
    offset: number,
    maxBytes: number
  ) => Promise<Buffer>
}

export type KnotportdMigrationBlobDestination = {
  readCapabilities: () => Promise<readonly string[]>
  readState: (manifest: KnotportdMigrationManifest) => Promise<KnotportdMigrationCatalogState>
  stageChunk: (
    request: KnotportdMigrationBlobChunkRequest
  ) => Promise<KnotportdMigrationBlobChunkResult>
}

/** Serve exported bytes, refusing any descriptor they were not exported as. */
export function exportedKnotportdMigrationBlobSource(
  blobs: readonly { descriptor: KnotportdMigrationBlobDescriptor; bytes: Buffer }[]
): KnotportdMigrationBlobSource {
  return {
    readChunk: async (descriptor, offset, maxBytes) => {
      const blob = blobs.find((entry) => sameKnotportdMigrationBlob(entry.descriptor, descriptor))
      if (!blob) {
        throw new Error(`knotportd_migration_source_blob_changed:${descriptor.blobKind}`)
      }
      return blob.bytes.subarray(offset, offset + maxBytes)
    }
  }
}

type KnotportdMigrationBlobTransfer = {
  source: KnotportdMigrationBlobSource
  manifest: KnotportdMigrationManifest
  blobs: readonly KnotportdMigrationBlobDescriptor[]
  destination: KnotportdMigrationBlobDestination
}

type StagedCatalogState = Extract<KnotportdMigrationCatalogState, { state: 'staged' }>

export async function transferKnotportdMigrationBlobs(
  transfer: KnotportdMigrationBlobTransfer
): Promise<void> {
  if (transfer.blobs.length === 0) {
    return
  }
  assertKnotportdMigrationBlobSet(transfer.blobs)
  const unsupported = findUnsupportedMigrationBlobKind(
    transfer.blobs,
    await transfer.destination.readCapabilities()
  )
  if (unsupported) {
    throw new Error(knotportdMigrationBlobKindUnsupportedBlocker(unsupported))
  }
  const offsets = receivedOffsets(transfer, await readStagedState(transfer))
  for (const blob of transfer.blobs) {
    let offset = offsets.get(knotportdMigrationBlobIdentity(blob)) ?? 0
    while (offset < blob.byteLength) {
      const bytes = await transfer.source.readChunk(
        blob,
        offset,
        Math.min(KNOTPORTD_MIGRATION_BLOB_CHUNK_BYTES, blob.byteLength - offset)
      )
      if (
        bytes.length === 0 ||
        bytes.length > KNOTPORTD_MIGRATION_BLOB_CHUNK_BYTES ||
        offset + bytes.length > blob.byteLength
      ) {
        throw new Error(`knotportd_migration_source_blob_changed:${blob.blobKind}`)
      }
      const request: KnotportdMigrationBlobChunkRequest = {
        migrationId: transfer.manifest.migrationId,
        manifestSha256: transfer.manifest.manifestSha256,
        blob: { ...blob },
        offset,
        bytesBase64: bytes.toString('base64')
      }
      offset = await stageChunkWithRecovery(transfer, request, offset + bytes.length)
    }
  }
  assertAllReceived(transfer, await readStagedState(transfer))
}

async function readStagedState(
  transfer: KnotportdMigrationBlobTransfer
): Promise<StagedCatalogState> {
  const state = await transfer.destination.readState(transfer.manifest)
  if (state.state !== 'staged') {
    throw new Error('knotportd_migration_blob_catalog_not_staged')
  }
  return state
}

function receivedOffsets(
  transfer: KnotportdMigrationBlobTransfer,
  state: StagedCatalogState
): Map<string, number> {
  const wanted = new Map(transfer.blobs.map((blob) => [knotportdMigrationBlobIdentity(blob), blob]))
  const offsets = new Map<string, number>()
  for (const upload of state.blobUploads ?? []) {
    const blob = wanted.get(knotportdMigrationBlobIdentity(upload))
    // A reused key with different bytes is another capture; restaging would mix them.
    if (!blob || !sameKnotportdMigrationBlob(blob, upload)) {
      throw new Error(`knotportd_migration_blob_descriptor_conflict:${upload.blobKind}`)
    }
    offsets.set(knotportdMigrationBlobIdentity(upload), upload.receivedBytes)
  }
  return offsets
}

function assertAllReceived(
  transfer: KnotportdMigrationBlobTransfer,
  state: StagedCatalogState
): void {
  const received = receivedOffsets(transfer, state)
  for (const blob of transfer.blobs) {
    if (received.get(knotportdMigrationBlobIdentity(blob)) !== blob.byteLength) {
      throw new Error(`knotportd_migration_blob_transfer_incomplete:${blob.blobKind}`)
    }
  }
}

async function stageChunkWithRecovery(
  transfer: KnotportdMigrationBlobTransfer,
  request: KnotportdMigrationBlobChunkRequest,
  expectedOffset: number
): Promise<number> {
  try {
    const result = await transfer.destination.stageChunk(request)
    if (result.receivedBytes !== expectedOffset) {
      throw new Error('knotportd_migration_blob_ack_invalid')
    }
    return result.receivedBytes
  } catch (error) {
    try {
      const observed = await transfer.destination.readState(transfer.manifest)
      const received =
        observed.state === 'staged'
          ? observed.blobUploads?.find(
              (entry) =>
                knotportdMigrationBlobIdentity(entry) ===
                knotportdMigrationBlobIdentity(request.blob)
            )?.receivedBytes
          : undefined
      if (received === expectedOffset) {
        return received
      }
    } catch {
      // Unverifiable chunks retain the original failure.
    }
    throw error
  }
}
