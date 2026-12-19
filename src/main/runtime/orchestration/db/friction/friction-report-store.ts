import { randomUUID } from 'node:crypto'
import type { OrchestrationDb } from '../orchestration-db'
import {
  FRICTION_LIST_DEFAULT_LIMIT,
  FRICTION_LIST_MAX_LIMIT,
  encodeFrictionCursor,
  isFrictionKind,
  isFrictionSeverity,
  normalizeFrictionKind,
  normalizeFrictionSeverity,
  type FrictionCursor,
  type FrictionListResult,
  type FrictionReportRecord,
  type FrictionSeverity
} from '../../../../../shared/harness/friction-report'
import {
  isHarnessProfile,
  type HarnessProfile
} from '../../../../../shared/harness/harness-profile'

/** Append-only harness friction telemetry for prompt and harness audits.
 *  Created with the tables on open, matching dispatch_token_usage so no version step is needed;
 *  kind_raw and severity are added in place to tables made before them (FRICTION_REPORTS_ADDED_COLUMNS). */
export const FRICTION_REPORTS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS friction_reports (
  id              TEXT PRIMARY KEY,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind            TEXT NOT NULL,
  kind_raw        TEXT,
  severity        TEXT,
  where_ref       TEXT NOT NULL,
  note            TEXT NOT NULL,
  task_id         TEXT,
  dispatch_id     TEXT,
  agent           TEXT,
  harness_profile TEXT
);
CREATE INDEX IF NOT EXISTS idx_friction_reports_created_at
  ON friction_reports(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_friction_reports_kind_created_at
  ON friction_reports(kind, created_at DESC, id DESC);
`

/** Nullable TEXT columns later builds added; an older database gains them on open. */
export const FRICTION_REPORTS_ADDED_COLUMNS = ['kind_raw', 'severity'] as const

export type RecordFrictionReportInput = {
  id?: string
  /** Any label; known categories become canonical, others are kept as kindRaw under `other`. */
  kind?: string | null
  severity?: string | null
  whereRef?: string | null
  note: string
  taskId?: string | null
  dispatchId?: string | null
  agent?: string | null
  harnessProfile?: string | null
}

export type ListFrictionReportsQuery = {
  /** Canonical UTC ISO 8601 lower bound (inclusive). */
  sinceIso?: string
  /** A canonical kind, or a raw label matched case-insensitively. */
  kind?: string
  limit?: number
  cursor?: FrictionCursor
}

function normalizeNullableString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeHarnessProfile(value: string | null | undefined): HarnessProfile | null {
  const normalized = normalizeNullableString(value)
  return normalized && isHarnessProfile(normalized) ? normalized : null
}

function readSeverity(value: unknown): FrictionSeverity | null {
  return typeof value === 'string' && isFrictionSeverity(value) ? value : null
}

function toFrictionReportRecord(row: Record<string, unknown>): FrictionReportRecord {
  const kind = typeof row.kind === 'string' && isFrictionKind(row.kind) ? row.kind : 'other'
  return {
    id: String(row.id),
    created_at: String(row.created_at),
    kind,
    kindRaw: typeof row.kind_raw === 'string' && row.kind_raw.length > 0 ? row.kind_raw : null,
    severity: readSeverity(row.severity),
    where_ref: String(row.where_ref ?? ''),
    note: String(row.note),
    task_id: typeof row.task_id === 'string' ? row.task_id : null,
    dispatch_id: typeof row.dispatch_id === 'string' ? row.dispatch_id : null,
    agent: typeof row.agent === 'string' ? row.agent : null,
    harness_profile:
      typeof row.harness_profile === 'string' && isHarnessProfile(row.harness_profile)
        ? row.harness_profile
        : null
  }
}

export function recordFrictionReport(
  db: OrchestrationDb,
  input: RecordFrictionReportInput,
  nowMs: number = Date.now()
): FrictionReportRecord {
  const id = normalizeNullableString(input.id) ?? randomUUID()
  const createdAt = new Date(nowMs).toISOString()
  const { kind, kindRaw } = normalizeFrictionKind(input.kind)
  const severity = normalizeFrictionSeverity(input.severity)
  const whereRef = (input.whereRef ?? '').trim()
  const note = input.note.trim()
  const taskId = normalizeNullableString(input.taskId)
  const dispatchId = normalizeNullableString(input.dispatchId)
  const agent = normalizeNullableString(input.agent)
  const harnessProfile = normalizeHarnessProfile(input.harnessProfile)

  db.db
    .prepare(
      `INSERT INTO friction_reports
         (id, created_at, kind, kind_raw, severity, where_ref, note, task_id, dispatch_id, agent,
          harness_profile)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      createdAt,
      kind,
      kindRaw,
      severity,
      whereRef,
      note,
      taskId,
      dispatchId,
      agent,
      harnessProfile
    )

  return {
    id,
    created_at: createdAt,
    kind,
    kindRaw,
    severity,
    where_ref: whereRef,
    note,
    task_id: taskId,
    dispatch_id: dispatchId,
    agent,
    harness_profile: harnessProfile
  }
}

export function listFrictionReports(
  db: OrchestrationDb,
  query: ListFrictionReportsQuery = {}
): FrictionListResult {
  const rawLimit = query.limit ?? FRICTION_LIST_DEFAULT_LIMIT
  const limit = Math.min(Math.max(1, Math.floor(rawLimit)), FRICTION_LIST_MAX_LIMIT)
  const conditions: string[] = []
  const bindings: (string | number)[] = []

  const kindFilter = query.kind === undefined ? undefined : normalizeFrictionKind(query.kind)
  if (kindFilter?.kind === 'other' && kindFilter.kindRaw !== null) {
    conditions.push('kind_raw = ? COLLATE NOCASE')
    bindings.push(kindFilter.kindRaw)
  } else if (kindFilter) {
    conditions.push('kind = ?')
    bindings.push(kindFilter.kind)
  }
  if (query.sinceIso !== undefined) {
    conditions.push('created_at >= ?')
    bindings.push(query.sinceIso)
  }
  if (query.cursor !== undefined) {
    conditions.push('(created_at, id) < (?, ?)')
    bindings.push(query.cursor.createdAt, query.cursor.id)
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = db.db
    .prepare(
      `SELECT id, created_at, kind, kind_raw, severity, where_ref, note, task_id, dispatch_id,
              agent, harness_profile
         FROM friction_reports
         ${whereClause}
        ORDER BY created_at DESC, id DESC
        LIMIT ?`
    )
    .all(...bindings, limit + 1)

  const hasMore = rows.length > limit
  const pageRows = hasMore ? rows.slice(0, limit) : rows
  const reports = pageRows.map(toFrictionReportRecord)
  const last = reports.at(-1)
  return {
    reports,
    count: reports.length,
    hasMore,
    nextCursor: hasMore && last ? encodeFrictionCursor(last.created_at, last.id) : null
  }
}
