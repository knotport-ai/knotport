import type {
  KnotportdMigrationCatalogState,
  KnotportdMigrationImportReceipt,
  KnotportdMigrationManifest
} from '../../../shared/knotportd-migration/knotportd-migration-manifest'
import { assertKnotportdMigrationReceiptMatchesManifest } from './catalog-commit/knotportd-catalog-records'

// A committed receipt stays authoritative even after live rows and snapshots change.
export function assertCommittedReceipt(
  receipt: KnotportdMigrationImportReceipt,
  manifest: KnotportdMigrationManifest
): void {
  if (receipt.manifestSha256 !== manifest.manifestSha256) {
    throw new Error('knotportd_migration_id_reused_with_different_manifest')
  }
  assertKnotportdMigrationReceiptMatchesManifest(receipt, manifest)
}

export function absentCatalogState(
  manifest: KnotportdMigrationManifest
): KnotportdMigrationCatalogState {
  return {
    state: 'absent',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256
  }
}

export function committedCatalogState(
  receipt: KnotportdMigrationImportReceipt
): KnotportdMigrationCatalogState {
  return {
    state: 'committed',
    migrationId: receipt.migrationId,
    manifestSha256: receipt.manifestSha256,
    receipt: structuredClone(receipt)
  }
}
