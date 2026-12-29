// What the host subscribed to, and how far each consumer of it has read.
import type SyncDatabase from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { canonicalEventArguments } from './mcp-event-identity'
import type { McpEventPlace } from './mcp-event-row-table'
import { mcpEventSubscriptionOf, mcpEventSubscriptionSummaryOf } from './mcp-event-store-rows'
import type {
  McpEventAdvance,
  McpEventServerKey,
  McpEventSourceRef,
  McpEventSubscription,
  McpEventSubscriptionState,
  McpEventSubscriptionSummary
} from './mcp-event-types'

export type McpEventHold = {
  subId: string
  source: McpEventSourceRef
  eventName: string
  arguments: Record<string, unknown>
  consumerId: string
  /** The consumer's own; the subscription reaches back as far as the longest of them. */
  maxAgeMs: number | null
  refCount: number
}

export class McpEventSubscriptionTable {
  constructor(private readonly db: SyncDatabase) {}

  read(subId: string): McpEventSubscription | null {
    const row = this.db.prepare('SELECT * FROM mcp_event_subscriptions WHERE sub_id = ?').get(subId)
    return row ? mcpEventSubscriptionOf(row) : null
  }

  list(sourceId: string): McpEventSubscriptionSummary[] {
    return this.db
      .prepare(
        'SELECT * FROM mcp_event_subscriptions WHERE source_id = ? ORDER BY event_name, sub_id'
      )
      .all(sourceId)
      .map(mcpEventSubscriptionSummaryOf)
  }

  allIds(): string[] {
    return this.db
      .prepare('SELECT sub_id FROM mcp_event_subscriptions')
      .all()
      .map((row) => String(row.sub_id))
  }

  /** @param head Where a consumer that is new to it starts. */
  hold(input: McpEventHold, head: number, now: number): McpEventSubscription | null {
    this.db
      .prepare(
        `INSERT INTO mcp_event_subscriptions
           (sub_id, source_id, event_name, args_json, ref_count, held_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(sub_id) DO UPDATE SET ref_count = excluded.ref_count,
           held_at = excluded.held_at`
      )
      .run(
        input.subId,
        input.source.sourceId,
        input.eventName,
        canonicalEventArguments(input.arguments),
        input.refCount,
        now
      )
    this.db
      .prepare(
        `INSERT INTO mcp_event_consumers (consumer_id, sub_id, last_row_id, max_age_ms)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(consumer_id, sub_id) DO UPDATE SET max_age_ms = excluded.max_age_ms`
      )
      .run(input.consumerId, input.subId, head, input.maxAgeMs)
    return this.reachAsFarAsAsked(input.subId)
  }

  letGo(
    consumerId: string,
    subId: string,
    refCount: number,
    now: number
  ): McpEventSubscription | null {
    this.db
      .prepare('DELETE FROM mcp_event_consumers WHERE consumer_id = ? AND sub_id = ?')
      .run(consumerId, subId)
    this.db
      .prepare('UPDATE mcp_event_subscriptions SET ref_count = ?, held_at = ? WHERE sub_id = ?')
      .run(refCount, now, subId)
    this.db
      .prepare(
        `DELETE FROM mcp_event_subscriptions WHERE sub_id = ?
           AND NOT EXISTS (SELECT 1 FROM mcp_event_consumers WHERE sub_id = ?)`
      )
      .run(subId, subId)
    return this.reachAsFarAsAsked(subId)
  }

  /** Counts every consumer with a place, not only those that came back in this run: one that comes
   *  later is still owed what it asked for. */
  private reachAsFarAsAsked(subId: string): McpEventSubscription | null {
    this.db
      .prepare(
        `UPDATE mcp_event_subscriptions SET max_age_ms = (
           SELECT CASE WHEN COUNT(*) = COUNT(max_age_ms) THEN MAX(max_age_ms) END
           FROM mcp_event_consumers WHERE sub_id = ?)
         WHERE sub_id = ?`
      )
      .run(subId, subId)
    return this.read(subId)
  }

  /** Nothing is held any more; the time each is unused starts now. */
  letAllGo(now: number): void {
    this.db
      .prepare('UPDATE mcp_event_subscriptions SET ref_count = 0, held_at = ? WHERE ref_count > 0')
      .run(now)
  }

  /** The same for every other principal of a server. */
  letOthersGo(server: McpEventServerKey, principalKey: string | null, now: number): void {
    this.db
      .prepare(
        `UPDATE mcp_event_subscriptions SET ref_count = 0, held_at = ?
         WHERE ref_count > 0 AND source_id IN (SELECT source_id FROM mcp_event_sources
           WHERE kind = ? AND server_id = ? AND principal_key IS NOT ?)`
      )
      .run(now, server.kind, server.serverId, principalKey)
  }

  dropUnusedSince(before: number): void {
    this.db
      .prepare('DELETE FROM mcp_event_subscriptions WHERE ref_count = 0 AND held_at < ?')
      .run(before)
  }

  forgetCursors(sourceId: string): void {
    this.db
      .prepare(
        `UPDATE mcp_event_subscriptions SET cursor = NULL, cursor_saved_at = NULL
         WHERE source_id = ?`
      )
      .run(sourceId)
  }

  settle(subId: string, state: McpEventSubscriptionState, error: string | null): void {
    this.db
      .prepare('UPDATE mcp_event_subscriptions SET state = ?, last_error = ? WHERE sub_id = ?')
      .run(state, error, subId)
  }

  /** Every stopped subscription of the source may be tried again. */
  reactivate(sourceId: string): void {
    this.db
      .prepare(
        `UPDATE mcp_event_subscriptions SET state = 'active', last_error = NULL
         WHERE source_id = ?`
      )
      .run(sourceId)
  }

  advance(
    subId: string,
    { cursor, deliveryMode }: McpEventAdvance,
    added: { gap: boolean; event: boolean },
    now: number
  ): void {
    this.db
      .prepare(
        `UPDATE mcp_event_subscriptions
         SET cursor = ?, cursor_saved_at = ?, last_gap_at = COALESCE(?, last_gap_at),
           last_event_at = COALESCE(?, last_event_at)
         WHERE sub_id = ?`
      )
      .run(cursor, now, added.gap ? now : null, added.event ? now : null, subId)
    if (deliveryMode) {
      this.db
        .prepare(
          `UPDATE mcp_event_subscriptions SET delivery_mode = ?, state = 'active', last_error = NULL
           WHERE sub_id = ?`
        )
        .run(deliveryMode, subId)
    }
  }

  /** Where a consumer is, while the source's sign-in lasts. */
  place(ref: McpEventSourceRef, consumerId: string, subId: string): McpEventPlace | null {
    const row = this.db
      .prepare(
        `SELECT c.last_row_id, c.max_age_ms FROM mcp_event_consumers c
         JOIN mcp_event_subscriptions s ON s.sub_id = c.sub_id
         JOIN mcp_event_sources o ON o.source_id = s.source_id
         WHERE c.consumer_id = ? AND c.sub_id = ?
           AND o.source_id = ? AND o.generation = ? AND o.signed_in = 1`
      )
      .get(consumerId, subId, ref.sourceId, ref.generation)
    return row ? placeOf(row) : null
  }

  movePlace(consumerId: string, subId: string, rowId: number): void {
    this.db
      .prepare(
        `UPDATE mcp_event_consumers SET last_row_id = MAX(last_row_id, ?)
         WHERE consumer_id = ? AND sub_id = ?`
      )
      .run(rowId, consumerId, subId)
  }
}

function placeOf(row: SqliteRow): McpEventPlace {
  return {
    rowId: Number(row.last_row_id),
    maxAgeMs: row.max_age_ms === null ? null : Number(row.max_age_ms)
  }
}
