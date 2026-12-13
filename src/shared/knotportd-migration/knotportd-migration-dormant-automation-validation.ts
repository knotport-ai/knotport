import { AutomationCanonicalLaunchSetup } from '../rpc-contract/automations/automation-params'
import { automationCanonicalDefinition } from '../automations/launch/automation-launch-setup'
import { assertAutomationExtraAgentArgs } from '../automations/launch/automation-extra-agent-args-record'
import { isTuiAgent } from '../agent-launch/catalog/tui-agent-config'
import type { Automation } from '../automations/automation-definition'
import type { AutomationRun } from '../automations/history/automation-run'
import { getAutomationRunRepoId } from '../automations/history/automation-run-identity'
import { KNOTPORTD_MIGRATION_BLOB_KIND_CONTRACTS } from './knotportd-migration-blob-transfer'
import type { KnotportdMigrationAutomationRunHistoryRef } from './knotportd-migration-manifest'
import {
  assertUnique,
  boundedArray,
  optionalFinite,
  optionalNullableString,
  requiredBoolean,
  requiredFinite,
  requiredRecord,
  requiredString,
  requiredStringOrEmpty
} from './knotportd-migration-dormant-value-validation'
import { parsePrecheck } from './knotportd-migration-dormant-automation-fields'
import { parseAutomationRun, parseContext } from './knotportd-migration-dormant-automation-run'

export function parseKnotportdMigrationDormantAutomations(value: unknown): Automation[] {
  const automations = boundedArray(value, parseAutomation, 'automations')
  assertUnique(automations, (entry) => entry.id, 'automation')
  return automations
}

export function parseKnotportdMigrationDormantAutomationRuns(value: unknown): AutomationRun[] {
  const runs = boundedArray(value, parseAutomationRun, 'automation_runs')
  assertUnique(runs, (entry) => entry.id, 'automation_run')
  return runs
}

export function parseKnotportdMigrationAutomationRunHistoryRef(
  value: unknown
): KnotportdMigrationAutomationRunHistoryRef {
  const record = requiredRecord(value, 'knotportd_migration_dormant_automation_run_history_invalid')
  const { sha256, byteLength } = record
  if (
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    typeof byteLength !== 'number' ||
    !Number.isSafeInteger(byteLength) ||
    byteLength < 1 ||
    byteLength > KNOTPORTD_MIGRATION_BLOB_KIND_CONTRACTS['automation-run-history'].maxBytes
  ) {
    throw new Error('knotportd_migration_dormant_automation_run_history_invalid')
  }
  return { sha256, byteLength }
}

export function assertKnotportdMigrationDormantAutomationReferences(args: {
  automations: readonly Automation[]
  automationRuns: readonly AutomationRun[]
  repositoryIds: ReadonlySet<string>
  owns: (value: string) => boolean
}): void {
  const automationIds = new Set(args.automations.map((entry) => entry.id))
  for (const automation of args.automations) {
    const repoId = getAutomationRunRepoId(automation)
    if (
      !args.repositoryIds.has(repoId) ||
      !contextBelongsToDestination(automation.runContext, args.repositoryIds) ||
      !contextBelongsToDestination(automation.sourceContext, args.repositoryIds) ||
      (automation.workspaceId !== null && !args.owns(automation.workspaceId))
    ) {
      throw new Error('knotportd_migration_dormant_automation_scope_invalid')
    }
  }
  for (const run of args.automationRuns) {
    if (
      !automationIds.has(run.automationId) ||
      !contextBelongsToDestination(run.runContext, args.repositoryIds) ||
      !contextBelongsToDestination(run.sourceContext, args.repositoryIds) ||
      (run.workspaceId !== null && !args.owns(run.workspaceId))
    ) {
      throw new Error('knotportd_migration_dormant_automation_run_scope_invalid')
    }
  }
}

function parseAutomation(value: unknown): Automation {
  const copy = structuredClone(value)
  if (!isMigratedAutomation(copy)) {
    throw new Error('knotportd_migration_dormant_automation_invalid')
  }
  // A disallowed flag or Reuse with extras would otherwise persist and fail every later run.
  try {
    assertAutomationExtraAgentArgs(copy)
  } catch {
    throw new Error('knotportd_migration_dormant_automation_extra_agent_args_invalid')
  }
  return automationCanonicalDefinition(copy)
}

/** Throws the specific field error; narrowing only follows these checks. */
function isMigratedAutomation(value: unknown): value is Automation {
  const record = requiredRecord(value, 'knotportd_migration_dormant_automation_invalid')
  requiredString(record.id, 'knotportd_migration_dormant_automation_id_invalid')
  requiredString(record.name, 'knotportd_migration_dormant_automation_name_invalid')
  requiredStringOrEmpty(record.prompt, 'knotportd_migration_dormant_automation_prompt_invalid')
  parsePrecheck(record.precheck)
  if (!isTuiAgent(record.agentId)) {
    throw new Error('knotportd_migration_dormant_automation_agent_invalid')
  }
  if (record.surface !== undefined && record.surface !== 'chat' && record.surface !== 'terminal') {
    throw new Error('knotportd_migration_dormant_automation_surface_invalid')
  }
  if (record.extraAgentArgs !== undefined && typeof record.extraAgentArgs !== 'string') {
    throw new Error('knotportd_migration_dormant_automation_extra_agent_args_invalid')
  }
  AutomationCanonicalLaunchSetup.parse({
    ...(record.launchPreferences !== undefined
      ? { launchPreferences: record.launchPreferences }
      : {}),
    ...(record.agentArgs !== undefined ? { agentArgs: record.agentArgs } : {})
  })
  if (record.launchSetup !== undefined) {
    AutomationCanonicalLaunchSetup.parse(record.launchSetup)
  }
  parseContext(record.runContext, 'workspace-run')
  parseContext(record.sourceContext, 'task-source')
  requiredString(record.projectId, 'knotportd_migration_dormant_automation_project_invalid')
  if (
    record.executionTargetType !== 'local' ||
    record.executionTargetId !== 'local' ||
    record.executionTargetGeneration !== undefined ||
    record.schedulerOwner !== 'remote_host_service' ||
    record.enabled !== false
  ) {
    throw new Error('knotportd_migration_dormant_automation_owner_invalid')
  }
  if (!['existing', 'new_per_run'].includes(String(record.workspaceMode))) {
    throw new Error('knotportd_migration_dormant_automation_workspace_mode_invalid')
  }
  optionalNullableString(
    record.workspaceId,
    'knotportd_migration_dormant_automation_workspace_invalid'
  )
  optionalNullableString(record.baseBranch, 'knotportd_migration_dormant_automation_branch_invalid')
  if (
    record.setupDecision !== undefined &&
    record.setupDecision !== 'run' &&
    record.setupDecision !== 'skip'
  ) {
    throw new Error('knotportd_migration_dormant_automation_setup_decision_invalid')
  }
  requiredBoolean(record.reuseSession, 'knotportd_migration_dormant_automation_reuse_invalid')
  requiredString(record.timezone, 'knotportd_migration_dormant_automation_timezone_invalid')
  requiredString(record.rrule, 'knotportd_migration_dormant_automation_rrule_invalid')
  for (const field of [
    'dtstart',
    'nextRunAt',
    'missedRunGraceMinutes',
    'createdAt',
    'updatedAt'
  ] as const) {
    requiredFinite(record[field], `knotportd_migration_dormant_automation_${field}_invalid`)
  }
  optionalFinite(record.lastRunAt, 'knotportd_migration_dormant_automation_last_run_invalid')
  if (record.missedRunPolicy !== 'run_once_within_grace') {
    throw new Error('knotportd_migration_dormant_automation_missed_policy_invalid')
  }
  return true
}

function contextBelongsToDestination(
  context: Automation['runContext'] | Automation['sourceContext'],
  repositoryIds: ReadonlySet<string>
): boolean {
  if (!context) {
    return true
  }
  if (context.hostId !== 'local') {
    return false
  }
  if (context.repoId && !repositoryIds.has(context.repoId)) {
    return false
  }
  return !context.projectHostSetupId || context.projectHostSetupId === context.repoId
}
