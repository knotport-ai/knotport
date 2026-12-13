import {
  knotportdMigrationAutomationRunHistoryBlob,
  withKnotportdMigrationAutomationRunHistory
} from '../../../../shared/knotportd-migration/knotportd-migration-automation-run-history'
import type { KnotportdMigrationManifest } from '../../../../shared/knotportd-migration/knotportd-migration-manifest'
import { readKnotportdMigrationBlob } from '../blob-transfer/knotportd-migration-blob-staging'

/** The manifest signs the history's digest, so its rows import with the catalog or not at all. */
export function withStagedAutomationRunHistory(
  manifest: KnotportdMigrationManifest,
  blobRoot: string
): KnotportdMigrationManifest {
  const ref = manifest.payload.dormantState?.automationRunHistory
  if (!ref) {
    return manifest
  }
  const descriptor = knotportdMigrationAutomationRunHistoryBlob(ref)
  return withKnotportdMigrationAutomationRunHistory(
    manifest,
    readKnotportdMigrationBlob(manifest, blobRoot, descriptor).toString('utf8')
  )
}
