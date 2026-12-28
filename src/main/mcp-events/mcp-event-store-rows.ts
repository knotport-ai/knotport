// Rows of mcp-events.sqlite as the rest of Knotport reads them.
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type {
  McpEventDeliveryMode,
  McpEventInboxRow,
  McpEventSource,
  McpEventSourceKind,
  McpEventSubscription,
  McpEventSubscriptionState,
  McpEventSubscriptionSummary
} from './mcp-event-types'

const SOURCE_KINDS = ['knotport-cloud', 'mcp-server'] as const satisfies McpEventSourceKind[]
const DELIVERY_MODES = ['push', 'poll'] as const satisfies McpEventDeliveryMode[]
const STATES = [
  'active',
  'paused',
  'forbidden',
  'not_found',
  'needs_sign_in'
] as const satisfies McpEventSubscriptionState[]

function textOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}

function objectOf(json: unknown): Record<string, unknown> | null {
  if (typeof json !== 'string') {
    return null
  }
  const value: unknown = JSON.parse(json)
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

/** Empty for a row of a kind only a newer build knows. */
export function mcpEventSourceOf(row: SqliteRow): McpEventSource[] {
  const kind = SOURCE_KINDS.find((known) => known === row.kind)
  if (!kind) {
    return []
  }
  return [
    {
      sourceId: String(row.source_id),
      kind,
      serverId: String(row.server_id),
      principalKey: String(row.principal_key),
      generation: Number(row.generation),
      enabled: row.enabled === 1,
      supported: row.supported === null ? null : row.supported === 1,
      lastListAt: numberOf(row.last_list_at),
      lastError: textOf(row.last_error)
    }
  ]
}

export function mcpEventSubscriptionOf(row: SqliteRow): McpEventSubscription {
  return {
    subId: String(row.sub_id),
    sourceId: String(row.source_id),
    eventName: String(row.event_name),
    arguments: objectOf(row.args_json) ?? {},
    cursor: textOf(row.cursor),
    cursorSavedAt: numberOf(row.cursor_saved_at),
    deliveryMode: DELIVERY_MODES.find((mode) => mode === row.delivery_mode) ?? null,
    // A state only a newer build knows is one it stopped in.
    state: STATES.find((state) => state === row.state) ?? 'paused',
    maxAgeMs: numberOf(row.max_age_ms),
    refCount: numberOf(row.ref_count) ?? 0,
    lastEventAt: numberOf(row.last_event_at),
    lastGapAt: numberOf(row.last_gap_at),
    lastError: textOf(row.last_error)
  }
}

export function mcpEventSubscriptionSummaryOf(row: SqliteRow): McpEventSubscriptionSummary {
  const { cursor: _cursor, ...summary } = mcpEventSubscriptionOf(row)
  return summary
}

/** @param maxAgeMs The reach back of the consumer the row is for. */
export function mcpEventInboxRowOf(row: SqliteRow, maxAgeMs: number | null): McpEventInboxRow {
  const kind = row.kind === 'event' ? 'event' : 'gap'
  const data = objectOf(row.data_json)
  return {
    rowId: Number(row.row_id),
    subId: String(row.sub_id),
    kind,
    eventId: textOf(row.event_id),
    eventName: String(row.event_name),
    occurredAt: numberOf(row.occurred_at),
    receivedAt: Number(row.received_at),
    expiresAt:
      kind === 'gap' || maxAgeMs === null
        ? null
        : Number(row.received_at) - Number(row.age_ms) + maxAgeMs,
    data,
    oversized: kind === 'event' && data === null,
    tainted: true
  }
}
