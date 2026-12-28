// The events received, and the gaps between them, in the order they arrived. Only the newest are kept.
import type SyncDatabase from '../sqlite/sync-database'
import { mcpEventInboxRowOf } from './mcp-event-store-rows'
import type { McpEventInboxRow, McpEventOccurrence, McpEventSubscription } from './mcp-event-types'

export type McpEventRowLimits = {
  /** Newest rows kept per subscription. */
  rows: number
  rowAgeMs: number
}

/** Where one consumer is, and how old an event it still wants. */
export type McpEventPlace = { rowId: number; maxAgeMs: number | null }

export class McpEventRowTable {
  constructor(
    private readonly db: SyncDatabase,
    private readonly limits: McpEventRowLimits
  ) {}

  /** The newest row's id: a consumer at it has seen everything so far. */
  head(subId: string): number {
    const row = this.db
      .prepare(
        `SELECT MAX(
           COALESCE((SELECT MAX(row_id) FROM mcp_event_inbox WHERE sub_id = ?), 0),
           COALESCE((SELECT pruned_row_id FROM mcp_event_subscriptions WHERE sub_id = ?), 0)
         ) AS head`
      )
      .get(subId, subId)
    return Number(row?.head ?? 0)
  }

  /** Rows after a place, oldest first, up to the next one too old for the consumer. Rows it does not
   *  get, because the limits removed them or they are too old, show as one gap in their place. */
  after(subId: string, place: McpEventPlace, limit: number, now: number): McpEventInboxRow[] {
    const held = this.db
      .prepare(
        `SELECT event_name, pruned_row_id, COALESCE(last_event_at, held_at) AS at
         FROM mcp_event_subscriptions WHERE sub_id = ?`
      )
      .get(subId)
    if (!held) {
      return []
    }
    const pruned = Number(held.pruned_row_id)
    const start = Math.max(place.rowId, pruned)
    const missedTo =
      this.expiredAfter(subId, start, place.maxAgeMs, now) ?? (place.rowId < pruned ? pruned : null)
    const rows = this.db
      .prepare(
        'SELECT * FROM mcp_event_inbox WHERE sub_id = ? AND row_id > ? ORDER BY row_id LIMIT ?'
      )
      .all(subId, missedTo ?? start, limit)
      .map((row) => mcpEventInboxRowOf(row, place.maxAgeMs))
    const tooOld = rows.findIndex(({ expiresAt }) => expiresAt !== null && expiresAt < now)
    const wanted = tooOld === -1 ? rows : rows.slice(0, tooOld)
    if (missedTo === null) {
      return wanted
    }
    const missed: McpEventInboxRow = {
      rowId: missedTo,
      subId,
      kind: 'gap',
      eventId: null,
      eventName: String(held.event_name),
      occurredAt: null,
      receivedAt: Number(held.at),
      expiresAt: null,
      data: null,
      oversized: false,
      tainted: true
    }
    return [missed, ...wanted]
  }

  /** The last row before the next event young enough, when any event before that one is too old. */
  private expiredAfter(
    subId: string,
    rowId: number,
    maxAgeMs: number | null,
    now: number
  ): number | null {
    if (maxAgeMs === null) {
      return null
    }
    const passed = this.db
      .prepare(
        `SELECT MAX(row_id) AS last, SUM(kind = 'event') AS events FROM mcp_event_inbox
         WHERE sub_id = ? AND row_id > ? AND row_id < COALESCE(
           (SELECT MIN(row_id) FROM mcp_event_inbox
            WHERE sub_id = ? AND row_id > ? AND kind = 'event'
              AND received_at - age_ms + ? >= ?),
           9223372036854775807)`
      )
      .get(subId, rowId, subId, rowId, maxAgeMs, now)
    return Number(passed?.events ?? 0) > 0 ? Number(passed?.last) : null
  }

  /** Adds an event, or a gap for null. False when the event is already there. */
  add(held: McpEventSubscription, event: McpEventOccurrence | null, now: number): boolean {
    // The subscription's own event name: the one in the event is only the server's word for it.
    const { changes } = this.db
      .prepare(
        `INSERT OR IGNORE INTO mcp_event_inbox
           (sub_id, kind, event_id, event_name, occurred_at, received_at, age_ms, data_json, tainted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        held.subId,
        event ? 'event' : 'gap',
        event?.eventId ?? null,
        held.eventName,
        event?.occurredAt ?? null,
        now,
        Math.round(event?.ageMs ?? 0),
        event?.dataJson ?? null
      )
    return Number(changes) > 0
  }

  /** Removes the rows over the limits, and remembers the last of them. */
  prune(subId: string, now: number): void {
    const last = this.db
      .prepare(
        `SELECT MAX(row_id) AS row_id FROM mcp_event_inbox WHERE sub_id = ? AND (received_at < ?
           OR row_id <= (SELECT row_id FROM mcp_event_inbox WHERE sub_id = ?
             ORDER BY row_id DESC LIMIT 1 OFFSET ?))`
      )
      .get(subId, now - this.limits.rowAgeMs, subId, this.limits.rows)?.row_id
    if (typeof last !== 'number') {
      return
    }
    this.db.prepare('DELETE FROM mcp_event_inbox WHERE sub_id = ? AND row_id <= ?').run(subId, last)
    this.db
      .prepare('UPDATE mcp_event_subscriptions SET pruned_row_id = ? WHERE sub_id = ?')
      .run(last, subId)
  }
}
