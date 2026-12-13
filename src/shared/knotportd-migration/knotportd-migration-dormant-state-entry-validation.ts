import type {
  KnotportdMigrationDormantRetiredNames,
  KnotportdMigrationDormantRetirementNamespace,
  KnotportdMigrationDormantWorktreeLineage,
  KnotportdMigrationDormantWorkspaceLineage,
  KnotportdMigrationDormantWorktreeMeta
} from './knotportd-migration-manifest'
import type { SparsePreset } from '../worktree/create-types'
import type { WorkspaceLineage, WorktreeLineage } from '../worktree/lineage-types'
import type { WorktreeMeta } from '../worktree/meta-types'
import type { RetiredNameRegistry } from '../worktree/naming/retired-name-registry'
import { parseWorkspaceKey } from '../workspace/identity/workspace-scope'
import {
  isString,
  optionalNullableString,
  requiredBoolean,
  requiredFinite,
  requiredRecord,
  requiredString,
  requiredStringOrEmpty,
  stringArray
} from './knotportd-migration-dormant-value-validation'

const MAX_RETIRED_NAMES = 2_048

export function parseWorktreeMetaEntry(value: unknown): KnotportdMigrationDormantWorktreeMeta {
  const record = requiredRecord(value, 'knotportd_migration_dormant_worktree_meta_invalid')
  const meta = structuredClone(record.meta)
  if (!isMigratedWorktreeMeta(meta)) {
    throw new Error('knotportd_migration_dormant_worktree_meta_value_invalid')
  }
  return {
    sourceKey: requiredString(record.sourceKey, 'knotportd_migration_dormant_source_key_invalid'),
    worktreeId: requiredString(
      record.worktreeId,
      'knotportd_migration_dormant_worktree_id_invalid'
    ),
    meta
  }
}

/** Throws the specific field error; narrowing only follows these checks. */
function isMigratedWorktreeMeta(value: unknown): value is WorktreeMeta {
  const meta = requiredRecord(value, 'knotportd_migration_dormant_worktree_meta_value_invalid')
  requiredStringOrEmpty(
    meta.displayName,
    'knotportd_migration_dormant_worktree_meta_display_name_invalid'
  )
  requiredStringOrEmpty(meta.comment, 'knotportd_migration_dormant_worktree_meta_comment_invalid')
  requiredBoolean(meta.isArchived, 'knotportd_migration_dormant_worktree_meta_archived_invalid')
  requiredBoolean(meta.isUnread, 'knotportd_migration_dormant_worktree_meta_unread_invalid')
  requiredBoolean(meta.isPinned, 'knotportd_migration_dormant_worktree_meta_pinned_invalid')
  requiredFinite(meta.sortOrder, 'knotportd_migration_dormant_worktree_meta_sort_order_invalid')
  requiredFinite(meta.lastActivityAt, 'knotportd_migration_dormant_worktree_meta_activity_invalid')
  return true
}

export function parseWorktreeLineageEntry(
  value: unknown
): KnotportdMigrationDormantWorktreeLineage {
  const record = requiredRecord(value, 'knotportd_migration_dormant_worktree_lineage_invalid')
  const lineage = parseWorktreeLineage(record.lineage)
  return {
    sourceKey: requiredString(record.sourceKey, 'knotportd_migration_dormant_source_key_invalid'),
    worktreeId: requiredString(
      record.worktreeId,
      'knotportd_migration_dormant_worktree_id_invalid'
    ),
    lineage
  }
}

export function parseWorkspaceLineageEntry(
  value: unknown
): KnotportdMigrationDormantWorkspaceLineage {
  const record = requiredRecord(value, 'knotportd_migration_dormant_workspace_lineage_invalid')
  const lineage = parseWorkspaceLineage(record.lineage)
  return {
    sourceKey: requiredString(record.sourceKey, 'knotportd_migration_dormant_source_key_invalid'),
    childWorkspaceKey: requiredString(
      record.childWorkspaceKey,
      'knotportd_migration_dormant_workspace_key_invalid'
    ),
    lineage
  }
}

function parseWorktreeLineage(value: unknown): WorktreeLineage {
  const copy = structuredClone(value)
  if (!isMigratedWorktreeLineage(copy)) {
    throw new Error('knotportd_migration_dormant_worktree_lineage_value_invalid')
  }
  return copy
}

/** Throws the specific field error; narrowing only follows these checks. */
function isMigratedWorktreeLineage(value: unknown): value is WorktreeLineage {
  const record = requiredRecord(value, 'knotportd_migration_dormant_worktree_lineage_value_invalid')
  requiredString(record.worktreeId, 'knotportd_migration_dormant_lineage_worktree_invalid')
  requiredString(record.worktreeInstanceId, 'knotportd_migration_dormant_lineage_instance_invalid')
  requiredString(record.parentWorktreeId, 'knotportd_migration_dormant_lineage_parent_invalid')
  requiredString(
    record.parentWorktreeInstanceId,
    'knotportd_migration_dormant_lineage_parent_instance_invalid'
  )
  parseLineageBase(record)
  return true
}

function parseWorkspaceLineage(value: unknown): WorkspaceLineage {
  const lineage = structuredClone(value)
  if (!isMigratedWorkspaceLineage(lineage)) {
    throw new Error('knotportd_migration_dormant_workspace_lineage_value_invalid')
  }
  return {
    ...lineage,
    childInstanceId: lineage.childInstanceId ?? null,
    parentInstanceId: lineage.parentInstanceId ?? null
  }
}

/** Throws the specific field error; narrowing only follows these checks. */
function isMigratedWorkspaceLineage(value: unknown): value is WorkspaceLineage {
  const record = requiredRecord(
    value,
    'knotportd_migration_dormant_workspace_lineage_value_invalid'
  )
  const child = requiredString(
    record.childWorkspaceKey,
    'knotportd_migration_dormant_lineage_child_invalid'
  )
  const parent = requiredString(
    record.parentWorkspaceKey,
    'knotportd_migration_dormant_lineage_parent_invalid'
  )
  if (!parseWorkspaceKey(child) || !parseWorkspaceKey(parent)) {
    throw new Error('knotportd_migration_dormant_lineage_workspace_key_invalid')
  }
  parseLineageBase(record)
  optionalNullableString(
    record.childInstanceId,
    'knotportd_migration_dormant_lineage_child_instance_invalid'
  )
  optionalNullableString(
    record.parentInstanceId,
    'knotportd_migration_dormant_lineage_parent_instance_invalid'
  )
  return true
}

function parseLineageBase(record: Record<string, unknown>): void {
  if (!['orchestration', 'cli', 'manual'].includes(String(record.origin))) {
    throw new Error('knotportd_migration_dormant_lineage_origin_invalid')
  }
  const capture = requiredRecord(
    record.capture,
    'knotportd_migration_dormant_lineage_capture_invalid'
  )
  if (!['explicit', 'inferred'].includes(String(capture.confidence))) {
    throw new Error('knotportd_migration_dormant_lineage_confidence_invalid')
  }
  requiredString(capture.source, 'knotportd_migration_dormant_lineage_source_invalid')
  requiredFinite(record.createdAt, 'knotportd_migration_dormant_lineage_created_at_invalid')
}

export function parseSparsePreset(value: unknown): SparsePreset {
  const copy = structuredClone(value)
  if (!isMigratedSparsePreset(copy)) {
    throw new Error('knotportd_migration_dormant_sparse_preset_invalid')
  }
  return copy
}

/** Throws the specific field error; narrowing only follows these checks. */
function isMigratedSparsePreset(value: unknown): value is SparsePreset {
  const record = requiredRecord(value, 'knotportd_migration_dormant_sparse_preset_invalid')
  requiredString(record.id, 'knotportd_migration_dormant_sparse_preset_id_invalid')
  requiredString(record.repoId, 'knotportd_migration_dormant_sparse_preset_repo_invalid')
  requiredString(record.name, 'knotportd_migration_dormant_sparse_preset_name_invalid')
  if (!Array.isArray(record.directories) || !record.directories.every(isString)) {
    throw new Error('knotportd_migration_dormant_sparse_preset_directories_invalid')
  }
  requiredFinite(record.createdAt, 'knotportd_migration_dormant_sparse_preset_created_at_invalid')
  requiredFinite(record.updatedAt, 'knotportd_migration_dormant_sparse_preset_updated_at_invalid')
  return true
}

export function parseRetiredNames(value: unknown): KnotportdMigrationDormantRetiredNames {
  const record = requiredRecord(value, 'knotportd_migration_dormant_retired_names_invalid')
  return {
    repoId: requiredString(record.repoId, 'knotportd_migration_dormant_retired_names_repo_invalid'),
    registry: parseRetiredNameRegistry(record.registry)
  }
}

export function parseRetirementNamespace(
  value: unknown
): KnotportdMigrationDormantRetirementNamespace {
  const record = requiredRecord(value, 'knotportd_migration_dormant_retirement_namespace_invalid')
  const sourceNamespaceKeys = stringArray(record.sourceNamespaceKeys)
  if (sourceNamespaceKeys.length === 0) {
    throw new Error('knotportd_migration_dormant_retirement_namespace_sources_invalid')
  }
  return {
    sourceNamespaceKeys,
    namespaceKey: requiredString(
      record.namespaceKey,
      'knotportd_migration_dormant_retirement_namespace_key_invalid'
    ),
    registry: parseRetiredNameRegistry(record.registry)
  }
}

function parseRetiredNameRegistry(value: unknown): RetiredNameRegistry {
  const record = requiredRecord(value, 'knotportd_migration_dormant_retired_registry_invalid')
  if (!Number.isInteger(record.exhaustedTiers) || Number(record.exhaustedTiers) < 0) {
    throw new Error('knotportd_migration_dormant_retired_registry_watermark_invalid')
  }
  const names = stringArray(record.names, MAX_RETIRED_NAMES)
  return { exhaustedTiers: Number(record.exhaustedTiers), names }
}
