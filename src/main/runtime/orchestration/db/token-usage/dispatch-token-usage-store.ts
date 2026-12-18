import type { OrchestrationDb } from '../orchestration-db'
import type { AgentTokenCounts } from '../../../../../shared/telemetry/schemas/telemetry-agent-token-usage-schema'
import type { DispatchTokenUsageSource } from '../../../../../shared/orchestration/dispatch-token-usage'
import { toSqliteUtcTimestamp } from '../utc-timestamp'

/** Token spend per Dispatch and agent session, plus the last running total each session reported.
 *  Created with the tables on open, so no version step is needed. */
export const DISPATCH_TOKEN_USAGE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS dispatch_token_usage (
  dispatch_id               TEXT NOT NULL,
  session_key               TEXT NOT NULL,
  source                    TEXT NOT NULL,
  input_tokens              INTEGER NOT NULL DEFAULT 0,
  output_tokens             INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens       INTEGER NOT NULL DEFAULT 0,
  cache_write_input_tokens  INTEGER NOT NULL DEFAULT 0,
  reports                   INTEGER NOT NULL DEFAULT 0,
  last_report_id            TEXT,
  updated_at                TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (dispatch_id, session_key)
);
CREATE TABLE IF NOT EXISTS agent_session_token_totals (
  session_key               TEXT PRIMARY KEY,
  input_tokens              INTEGER NOT NULL DEFAULT 0,
  output_tokens             INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens       INTEGER NOT NULL DEFAULT 0,
  cache_write_input_tokens  INTEGER NOT NULL DEFAULT 0,
  updated_at                TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS trg_dispatch_contexts_delete_token_usage
  AFTER DELETE ON dispatch_contexts
BEGIN
  DELETE FROM dispatch_token_usage WHERE dispatch_id = OLD.id;
END;
`

/** The final turn's usage arrives after the worker reported done, so a just-settled Dispatch still collects it. */
export const SETTLED_DISPATCH_USAGE_GRACE_MS = 15 * 60 * 1000
/** Running totals of sessions idle this long are forgotten; a later total then counts from zero. */
const SESSION_TOTAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export type AgentTokenUsageReport = {
  /** The Knotport session whose provider reported the usage. */
  knotportSessionId: string
  /** Accumulation key: the session, or one provider thread inside it. */
  sessionKey: string
  source: DispatchTokenUsageSource
  /** `delta` counts one turn; `cumulative` is the session key's running total so far. */
  mode: 'delta' | 'cumulative'
  counts: AgentTokenCounts
  /** Provider frame id; a repeat of the last folded report is ignored. */
  reportId?: string | null
}

const COUNT_COLUMNS = [
  'input_tokens',
  'output_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens'
] as const

function clampCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function rowCounts(row: Record<string, unknown> | undefined): AgentTokenCounts | null {
  if (!row) {
    return null
  }
  return {
    input_tokens: clampCount(Number(row.input_tokens)),
    output_tokens: clampCount(Number(row.output_tokens)),
    cached_input_tokens: clampCount(Number(row.cached_input_tokens)),
    cache_write_input_tokens: clampCount(Number(row.cache_write_input_tokens))
  }
}

/** The Dispatch a session is working on now, or the one it settled moments ago. */
export function findUsageDispatchForSession(
  db: OrchestrationDb,
  knotportSessionId: string,
  nowMs: number
): string | null {
  const row = db.db
    .prepare(
      `SELECT id FROM dispatch_contexts
        WHERE assignee_knotport_session_id = ?
          AND (status IN ('pending', 'dispatched')
               OR (completed_at IS NOT NULL AND completed_at >= ?))
        ORDER BY CASE WHEN status IN ('pending', 'dispatched') THEN 0 ELSE 1 END, rowid DESC
        LIMIT 1`
    )
    .get(knotportSessionId, toSqliteUtcTimestamp(nowMs - SETTLED_DISPATCH_USAGE_GRACE_MS))
  return row && typeof row.id === 'string' ? row.id : null
}

/** Turn a running total into what it added since the last total this session key reported. */
function cumulativeDelta(
  db: OrchestrationDb,
  sessionKey: string,
  total: AgentTokenCounts,
  now: string
): AgentTokenCounts {
  const previous = rowCounts(
    db.db
      .prepare(
        `SELECT input_tokens, output_tokens, cached_input_tokens, cache_write_input_tokens
           FROM agent_session_token_totals WHERE session_key = ?`
      )
      .get(sessionKey)
  )
  db.db
    .prepare(
      `INSERT INTO agent_session_token_totals
         (session_key, input_tokens, output_tokens, cached_input_tokens, cache_write_input_tokens, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_key) DO UPDATE SET
         input_tokens = MAX(input_tokens, excluded.input_tokens),
         output_tokens = MAX(output_tokens, excluded.output_tokens),
         cached_input_tokens = MAX(cached_input_tokens, excluded.cached_input_tokens),
         cache_write_input_tokens = MAX(cache_write_input_tokens, excluded.cache_write_input_tokens),
         updated_at = excluded.updated_at`
    )
    .run(sessionKey, ...COUNT_COLUMNS.map((column) => total[column]), now)
  // A total below the last one is a stale or replayed frame; it adds nothing.
  const delta = { ...total }
  for (const column of COUNT_COLUMNS) {
    delta[column] = Math.max(0, total[column] - (previous?.[column] ?? 0))
  }
  return delta
}

function sanitizedCounts(counts: AgentTokenCounts): AgentTokenCounts {
  return {
    input_tokens: clampCount(counts.input_tokens),
    output_tokens: clampCount(counts.output_tokens),
    cached_input_tokens: clampCount(counts.cached_input_tokens),
    cache_write_input_tokens: clampCount(counts.cache_write_input_tokens)
  }
}

/** Fold one provider usage report into the Dispatch its session is working on.
 *  Returns that Dispatch's id, or null when the session works on none. */
export function recordAgentTokenUsage(
  db: OrchestrationDb,
  report: AgentTokenUsageReport,
  nowMs: number = Date.now()
): string | null {
  db.db.exec('SAVEPOINT record_agent_token_usage')
  try {
    const dispatchId = foldAgentTokenUsage(db, report, nowMs)
    db.db.exec('RELEASE record_agent_token_usage')
    return dispatchId
  } catch (error) {
    db.db.exec('ROLLBACK TO record_agent_token_usage')
    db.db.exec('RELEASE record_agent_token_usage')
    throw error
  }
}

function foldAgentTokenUsage(
  db: OrchestrationDb,
  report: AgentTokenUsageReport,
  nowMs: number
): string | null {
  const counts = sanitizedCounts(report.counts)
  const now = toSqliteUtcTimestamp(nowMs)
  // Running totals advance even with no Dispatch, so a later Dispatch counts only its own spend.
  const added =
    report.mode === 'cumulative' ? cumulativeDelta(db, report.sessionKey, counts, now) : counts
  if (report.mode === 'cumulative') {
    db.db
      .prepare('DELETE FROM agent_session_token_totals WHERE updated_at < ?')
      .run(toSqliteUtcTimestamp(nowMs - SESSION_TOTAL_RETENTION_MS))
  }
  const dispatchId = findUsageDispatchForSession(db, report.knotportSessionId, nowMs)
  if (!dispatchId || COUNT_COLUMNS.every((column) => added[column] === 0)) {
    return dispatchId
  }
  const reportId = report.reportId ?? null
  if (reportId !== null) {
    const last = db.db
      .prepare(
        'SELECT last_report_id FROM dispatch_token_usage WHERE dispatch_id = ? AND session_key = ?'
      )
      .get(dispatchId, report.sessionKey)
    if (last?.last_report_id === reportId) {
      return dispatchId
    }
  }
  db.db
    .prepare(
      `INSERT INTO dispatch_token_usage
         (dispatch_id, session_key, source, input_tokens, output_tokens, cached_input_tokens,
          cache_write_input_tokens, reports, last_report_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT(dispatch_id, session_key) DO UPDATE SET
         source = excluded.source,
         input_tokens = input_tokens + excluded.input_tokens,
         output_tokens = output_tokens + excluded.output_tokens,
         cached_input_tokens = cached_input_tokens + excluded.cached_input_tokens,
         cache_write_input_tokens = cache_write_input_tokens + excluded.cache_write_input_tokens,
         reports = reports + 1,
         last_report_id = COALESCE(excluded.last_report_id, last_report_id),
         updated_at = excluded.updated_at`
    )
    .run(
      dispatchId,
      report.sessionKey,
      report.source,
      ...COUNT_COLUMNS.map((column) => added[column]),
      reportId,
      now
    )
  return dispatchId
}
