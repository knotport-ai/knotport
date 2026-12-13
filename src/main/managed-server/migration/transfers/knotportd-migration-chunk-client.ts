import { parseKnotportdMigrationSnapshotChunkResult } from '../../../../shared/knotportd-migration/knotportd-migration-scrollback'
import type {
  KnotportdMigrationSnapshotChunkRequest,
  KnotportdMigrationSnapshotChunkResult
} from '../../../../shared/knotportd-migration/knotportd-migration-scrollback'

import {
  findUnsupportedMigrationBlobKind,
  knotportdMigrationBlobKindUnsupportedBlocker,
  parseKnotportdMigrationBlobChunkResult
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'

import type {
  KnotportdMigrationBlobChunkRequest,
  KnotportdMigrationBlobChunkResult
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'

import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { CatalogRequestOptions } from '../catalog/knotportd-migration-request'
import { sendSupportedMigrationRequest } from '../catalog/knotportd-migration-request'

export async function stageRemoteKnotportdMigrationSnapshotChunk(
  pairingCode: string,
  request: KnotportdMigrationSnapshotChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<KnotportdMigrationSnapshotChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('knotportd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'knotportd.migration.stageSnapshotChunk',
    request,
    options
  )
  if (!response.ok) {
    throw new Error(`knotportd_migration_snapshot_failed:${response.error.message}`)
  }
  return parseKnotportdMigrationSnapshotChunkResult(response.result, request)
}

export async function stageRemoteKnotportdMigrationBlobChunk(
  pairingCode: string,
  request: KnotportdMigrationBlobChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<KnotportdMigrationBlobChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('knotportd_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'knotportd.migration.stageBlobChunk',
    request,
    options,
    false,
    null,
    // Recheck every request so a downgraded destination cannot stage an unsupported blob kind.
    (capabilities) => {
      const unsupported = findUnsupportedMigrationBlobKind([request.blob], capabilities)
      if (unsupported) {
        throw new Error(knotportdMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`knotportd_migration_blob_failed:${response.error.message}`)
  }
  return parseKnotportdMigrationBlobChunkResult(response.result, request)
}
