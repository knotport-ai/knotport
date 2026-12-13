import { createHash } from 'node:crypto'

import {
  type KnotportdMigrationBlobDescriptor,
  sameKnotportdMigrationBlob
} from '../../../../shared/knotportd-migration/knotportd-migration-blob-transfer'
import {
  MAX_KNOTPORTD_MIGRATION_TERMINAL_RESTORE_HINTS_BYTES,
  KNOTPORTD_MIGRATION_TERMINAL_RESTORE_HINTS_KEY,
  KNOTPORTD_MIGRATION_TERMINAL_RESTORE_HINTS_VERSION,
  parseKnotportdMigrationTerminalRestoreHintsDocument,
  type KnotportdMigrationTerminalRestoreHint
} from '../../../../shared/knotportd-migration/knotportd-migration-terminal-restore-hints'
import type { KnotportdMigrationBlobSource } from '../../../managed-server/migration/transfers/knotportd-migration-blob-coordinator'

export type WslMoveRestoreHintsBlob = {
  descriptor: KnotportdMigrationBlobDescriptor
  bytes: Buffer
  source: KnotportdMigrationBlobSource
}

/** Omit the blob when there are no hints. */
export function buildWslMoveRestoreHintsBlob(
  hints: readonly KnotportdMigrationTerminalRestoreHint[]
): WslMoveRestoreHintsBlob | null {
  if (hints.length === 0) {
    return null
  }
  // Validate before staging so malformed hints fail while the source still owns the move.
  const document = parseKnotportdMigrationTerminalRestoreHintsDocument({
    version: KNOTPORTD_MIGRATION_TERMINAL_RESTORE_HINTS_VERSION,
    hints: hints.map((hint) => ({ paneKey: hint.paneKey, cwd: hint.cwd }))
  })
  const bytes = Buffer.from(JSON.stringify(document), 'utf8')
  if (bytes.length > MAX_KNOTPORTD_MIGRATION_TERMINAL_RESTORE_HINTS_BYTES) {
    throw new Error('knotportd_migration_terminal_restore_hints_too_large')
  }
  const descriptor: KnotportdMigrationBlobDescriptor = {
    blobKind: 'terminal-restore-hints',
    key: KNOTPORTD_MIGRATION_TERMINAL_RESTORE_HINTS_KEY,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    byteLength: bytes.length
  }
  return {
    descriptor,
    bytes,
    source: {
      readChunk: async (requested, offset, maxBytes) => {
        if (!sameKnotportdMigrationBlob(requested, descriptor)) {
          throw new Error(`knotportd_migration_source_blob_changed:${requested.blobKind}`)
        }
        return bytes.subarray(offset, offset + maxBytes)
      }
    }
  }
}
