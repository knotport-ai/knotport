import type { OrchestrationDb } from '../orchestration-db'
import {
  AGENT_TOKEN_COUNT_FIELDS,
  DISPATCH_TOKEN_USAGE_UNREPORTED_FIELDS,
  isDispatchTokenUsageSource,
  type DispatchSessionTokenUsage,
  type DispatchTokenCountField,
  type DispatchTokenUsage,
  type DispatchTokenUsageSource
} from '../../../../../shared/orchestration/dispatch-token-usage'
import { exposeUtcTimestamp } from '../utc-timestamp'

function count(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

function sessionUsage(row: Record<string, unknown>): DispatchSessionTokenUsage | null {
  if (typeof row.session_key !== 'string' || !isDispatchTokenUsageSource(row.source)) {
    return null
  }
  return {
    session_key: row.session_key,
    source: row.source,
    input_tokens: count(row.input_tokens),
    output_tokens: count(row.output_tokens),
    cached_input_tokens: count(row.cached_input_tokens),
    cache_write_input_tokens: count(row.cache_write_input_tokens),
    reports: count(row.reports),
    updated_at: exposeUtcTimestamp(typeof row.updated_at === 'string' ? row.updated_at : null) ?? ''
  }
}

/** Every session's token spend on one Dispatch, summed; null when nothing was recorded. */
export function readDispatchTokenUsage(
  db: OrchestrationDb,
  dispatchId: string
): DispatchTokenUsage | null {
  const sessions = db.db
    .prepare(
      `SELECT session_key, source, input_tokens, output_tokens, cached_input_tokens,
              cache_write_input_tokens, reports, updated_at
         FROM dispatch_token_usage WHERE dispatch_id = ?
        ORDER BY updated_at ASC, session_key ASC`
    )
    .all(dispatchId)
    .map(sessionUsage)
    .filter((session) => session !== null)
  if (sessions.length === 0) {
    return null
  }
  const sources = new Set<DispatchTokenUsageSource>()
  const unreported = new Set<DispatchTokenCountField>()
  const usage: DispatchTokenUsage = {
    dispatch_id: dispatchId,
    input_tokens: 0,
    output_tokens: 0,
    cached_input_tokens: 0,
    cache_write_input_tokens: 0,
    reports: 0,
    sources: [],
    unreported_fields: [],
    updated_at: '',
    sessions
  }
  for (const session of sessions) {
    for (const field of AGENT_TOKEN_COUNT_FIELDS) {
      usage[field] += session[field]
    }
    usage.reports += session.reports
    sources.add(session.source)
    for (const field of DISPATCH_TOKEN_USAGE_UNREPORTED_FIELDS[session.source]) {
      unreported.add(field)
    }
    if (session.updated_at > usage.updated_at) {
      usage.updated_at = session.updated_at
    }
  }
  usage.sources = [...sources].sort()
  usage.unreported_fields = AGENT_TOKEN_COUNT_FIELDS.filter((field) => unreported.has(field))
  return usage
}
