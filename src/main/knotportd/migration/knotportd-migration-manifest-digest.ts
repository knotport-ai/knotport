import { createHash } from 'node:crypto'
import {
  knotportdMigrationManifestHashInput,
  serializeKnotportdMigrationValue,
  type KnotportdMigrationManifest
} from '../../../shared/knotportd-migration/knotportd-migration-manifest'

export function computeKnotportdMigrationManifestSha256(
  manifest: Omit<KnotportdMigrationManifest, 'manifestSha256'>
): string {
  return createHash('sha256').update(knotportdMigrationManifestHashInput(manifest)).digest('hex')
}

/** Hash the received manifest: unknown fields from newer peers are part of its signature. */
export function assertKnotportdMigrationManifestDigest(manifest: unknown): void {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    throw new Error('knotportd_migration_manifest_invalid')
  }
  const unsigned = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => key !== 'manifestSha256')
  )
  const digest = createHash('sha256')
    .update(serializeKnotportdMigrationValue(unsigned))
    .digest('hex')
  if (!('manifestSha256' in manifest) || digest !== manifest.manifestSha256) {
    throw new Error('knotportd_migration_manifest_digest_mismatch')
  }
}
