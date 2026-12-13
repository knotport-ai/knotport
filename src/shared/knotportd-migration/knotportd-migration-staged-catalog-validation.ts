import type { KnotportdMigrationStagedCatalog } from './knotportd-migration-manifest'
import {
  KNOTPORTD_MIGRATION_MANIFEST_VERSION,
  parseKnotportdMigrationManifest
} from './knotportd-migration-manifest-validation'
import { isRecord } from './knotportd-migration-manifest-fields'

export const MAX_KNOTPORTD_MIGRATION_STAGED_CATALOGS = 4

export function normalizeKnotportdMigrationStagedCatalogs(
  value: unknown
): KnotportdMigrationStagedCatalog[] {
  if (!Array.isArray(value)) {
    return []
  }
  const staged: KnotportdMigrationStagedCatalog[] = []
  const seen = new Set<string>()
  for (let index = value.length - 1; index >= 0; index--) {
    try {
      const entry = parseStagedCatalog(value[index])
      if (!seen.has(entry.manifest.migrationId)) {
        seen.add(entry.manifest.migrationId)
        staged.push(entry)
        if (staged.length === MAX_KNOTPORTD_MIGRATION_STAGED_CATALOGS) {
          break
        }
      }
    } catch {
      // Invalid staging cannot prove fencing; drop it fail-closed.
    }
  }
  // Keep the migration journal runnable in the documented Node 18 rollback slot.
  return staged.reduceRight<KnotportdMigrationStagedCatalog[]>((reversed, entry) => {
    reversed.push(entry)
    return reversed
  }, [])
}

function parseStagedCatalog(value: unknown): KnotportdMigrationStagedCatalog {
  if (!isRecord(value) || value.version !== KNOTPORTD_MIGRATION_MANIFEST_VERSION) {
    throw new Error('knotportd_migration_staged_catalog_invalid')
  }
  const stagedAt = typeof value.stagedAt === 'string' ? value.stagedAt : ''
  if (!Number.isFinite(Date.parse(stagedAt))) {
    throw new Error('knotportd_migration_staged_at_invalid')
  }
  return {
    version: KNOTPORTD_MIGRATION_MANIFEST_VERSION,
    manifest: parseKnotportdMigrationManifest(value.manifest),
    stagedAt
  }
}
