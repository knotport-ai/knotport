import { AutomationCanonicalLaunchSetup } from '../rpc-contract/automations/automation-params'
import type { AutomationRun } from '../automations/history/automation-run'
import {
  optionalFinite,
  optionalNullableString,
  optionalPositiveInteger,
  requiredFinite,
  requiredRecord,
  requiredString
} from './knotportd-migration-dormant-value-validation'
import {
  parseOutputSnapshot,
  parsePrecheckResult,
  parseUsage
} from './knotportd-migration-dormant-automation-fields'

export const FINAL_RUN_STATUSES = new Set<unknown>([
  'completed',
  'dispatch_failed',
  'skipped_precheck',
  'skipped_missed',
  'skipped_unavailable',
  'skipped_needs_interactive_auth'
])

export function parseAutomationRun(value: unknown): AutomationRun {
  const copy = structuredClone(value)
  if (!isMigratedAutomationRun(copy)) {
    throw new Error('knotportd_migration_dormant_automation_run_invalid')
  }
  return copy
}

/** Throws the specific field error; narrowing only follows these checks. */
export function isMigratedAutomationRun(value: unknown): value is AutomationRun {
  const record = requiredRecord(value, 'knotportd_migration_dormant_automation_run_invalid')
  requiredString(record.id, 'knotportd_migration_dormant_automation_run_id_invalid')
  requiredString(record.automationId, 'knotportd_migration_dormant_automation_run_owner_invalid')
  AutomationCanonicalLaunchSetup.parse({
    ...(record.launchPreferences !== undefined
      ? { launchPreferences: record.launchPreferences }
      : {}),
    ...(record.agentArgs !== undefined ? { agentArgs: record.agentArgs } : {})
  })
  parseContext(record.runContext, 'workspace-run')
  parseContext(record.sourceContext, 'task-source')
  requiredString(record.title, 'knotportd_migration_dormant_automation_run_title_invalid')
  requiredFinite(record.scheduledFor, 'knotportd_migration_dormant_automation_run_schedule_invalid')
  if (!FINAL_RUN_STATUSES.has(record.status)) {
    throw new Error('knotportd_migration_dormant_automation_run_status_invalid')
  }
  if (record.trigger !== 'scheduled' && record.trigger !== 'manual') {
    throw new Error('knotportd_migration_dormant_automation_run_trigger_invalid')
  }
  optionalNullableString(
    record.workspaceId,
    'knotportd_migration_dormant_automation_run_workspace_invalid'
  )
  optionalNullableString(
    record.workspaceDisplayName,
    'knotportd_migration_dormant_automation_run_workspace_name_invalid'
  )
  if (record.sessionKind !== 'terminal' && record.sessionKind !== 'chat') {
    throw new Error('knotportd_migration_dormant_automation_run_session_invalid')
  }
  for (const field of [
    'chatSessionId',
    'terminalSessionId',
    'terminalPaneKey',
    'terminalPtyId',
    'error'
  ] as const) {
    optionalNullableString(
      record[field],
      `knotportd_migration_dormant_automation_run_${field}_invalid`
    )
  }
  if (
    record.sessionKind === 'chat' &&
    [record.terminalSessionId, record.terminalPaneKey, record.terminalPtyId].some(
      (value) => value != null
    )
  ) {
    throw new Error('knotportd_migration_dormant_automation_run_session_invalid')
  }
  if (record.sessionKind === 'terminal' && record.chatSessionId != null) {
    throw new Error('knotportd_migration_dormant_automation_run_session_invalid')
  }
  parseOutputSnapshot(record.outputSnapshot)
  parsePrecheckResult(record.precheckResult)
  parseUsage(record.usage)
  optionalFinite(
    record.startedAt,
    'knotportd_migration_dormant_automation_run_started_invalid',
    true
  )
  optionalFinite(
    record.dispatchedAt,
    'knotportd_migration_dormant_automation_run_dispatched_invalid',
    true
  )
  optionalFinite(record.launchedAt, 'knotportd_migration_dormant_automation_run_launched_invalid')
  requiredFinite(record.createdAt, 'knotportd_migration_dormant_automation_run_created_invalid')
  optionalPositiveInteger(
    record.runNumber,
    'knotportd_migration_dormant_automation_run_number_invalid'
  )
  optionalPositiveInteger(
    record.occurrenceCount,
    'knotportd_migration_dormant_automation_occurrence_count_invalid'
  )
  optionalFinite(
    record.lastOccurrenceAt,
    'knotportd_migration_dormant_automation_last_occurrence_invalid'
  )
  return true
}

export function parseContext(value: unknown, kind: 'workspace-run' | 'task-source'): void {
  if (value === undefined || value === null) {
    return
  }
  const record = requiredRecord(value, 'knotportd_migration_dormant_automation_context_invalid')
  if (record.kind !== kind || record.hostId !== 'local') {
    throw new Error('knotportd_migration_dormant_automation_context_owner_invalid')
  }
  requiredString(record.projectId, 'knotportd_migration_dormant_automation_context_project_invalid')
  optionalNullableString(
    record.projectHostSetupId,
    'knotportd_migration_dormant_automation_context_setup_invalid'
  )
  optionalNullableString(
    record.repoId,
    'knotportd_migration_dormant_automation_context_repo_invalid'
  )
  if (kind === 'workspace-run') {
    requiredString(
      record.projectHostSetupId,
      'knotportd_migration_dormant_automation_context_setup_invalid'
    )
    requiredString(record.repoId, 'knotportd_migration_dormant_automation_context_repo_invalid')
    requiredString(record.path, 'knotportd_migration_dormant_automation_context_path_invalid')
  } else if (!['github', 'gitlab', 'linear'].includes(String(record.provider))) {
    throw new Error('knotportd_migration_dormant_automation_context_provider_invalid')
  }
}
