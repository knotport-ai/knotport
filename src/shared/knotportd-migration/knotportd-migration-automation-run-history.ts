/** Finished automation runs travel as one blob; the signed manifest carries only its digest, so run
 * history never bounds the manifest. Format changes require a new capability. */
import type { AutomationRun } from '../automations/history/automation-run'
import type { KnotportdMigrationBlobDescriptor } from './knotportd-migration-blob-transfer'
import {
  serializeKnotportdMigrationValue,
  type KnotportdMigrationAutomationRunHistoryRef,
  type KnotportdMigrationManifest
} from './knotportd-migration-manifest'
import { parseKnotportdMigrationCatalogPayload } from './knotportd-migration-manifest-validation'
import { requiredRecord } from './knotportd-migration-dormant-value-validation'

const KNOTPORTD_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION = 1

/** Canonical, so a re-export of an unchanged source reproduces the journaled digest. */
export function serializeKnotportdMigrationAutomationRunHistory(
  runs: readonly AutomationRun[]
): string {
  return serializeKnotportdMigrationValue({
    version: KNOTPORTD_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION,
    runs
  })
}

export function knotportdMigrationAutomationRunHistoryBlob(
  ref: KnotportdMigrationAutomationRunHistoryRef
): KnotportdMigrationBlobDescriptor {
  return { blobKind: 'automation-run-history', key: 'migration', ...ref }
}

/** Blobs the manifest itself names; its commit is refused until they are staged. */
export function knotportdMigrationManifestBlobs(
  manifest: Pick<KnotportdMigrationManifest, 'payload'>
): KnotportdMigrationBlobDescriptor[] {
  const ref = manifest.payload.dormantState?.automationRunHistory
  return ref ? [knotportdMigrationAutomationRunHistoryBlob(ref)] : []
}

/** The manifest with its runs inline, validated against its own catalog as inline runs would be. */
export function withKnotportdMigrationAutomationRunHistory<
  T extends Pick<KnotportdMigrationManifest, 'payload'>
>(manifest: T, text: string): T {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    throw new Error('knotportd_migration_automation_run_history_invalid')
  }
  const record = requiredRecord(document, 'knotportd_migration_automation_run_history_invalid')
  if (record.version !== KNOTPORTD_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION) {
    throw new Error('knotportd_migration_automation_run_history_version_unsupported')
  }
  const { automationRunHistory: _ref, ...dormantState } = manifest.payload.dormantState ?? {}
  return {
    ...manifest,
    payload: parseKnotportdMigrationCatalogPayload({
      ...manifest.payload,
      dormantState: { ...dormantState, automationRuns: record.runs }
    })
  }
}
