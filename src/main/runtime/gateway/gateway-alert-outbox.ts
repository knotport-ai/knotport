import {
  GATEWAY_ALERT_FRESHNESS_MS,
  GatewayAlertIntentSchema,
  type GatewayAlertIntent
} from '../../../shared/gateway/gateway-network-v1'
import { GATEWAY_SCHEMA_VERSION, type GatewayRecord } from '../../../shared/gateway/gateway-v1'
import type Database from '../../sqlite/sync-database'

export type GatewayPendingAlert = { sequence: number; intent: GatewayAlertIntent }

/** An acknowledged occurrence stays known after event history and the pending row's payload expire. */
export class GatewayAlertOutbox {
  constructor(private readonly db: Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS gateway_alert_intents (
      occurrence_id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL UNIQUE,
      sequence INTEGER NOT NULL,
      fresh_until INTEGER NOT NULL,
      intent TEXT
    )`)
  }

  enqueue(installationId: string, eventId: string, record: GatewayRecord, now: number): void {
    if (record.kind !== 'attention') {
      return
    }
    const { attention } = record
    if (attention.kind === 'decision' && (attention.status !== 'open' || !attention.target)) {
      return
    }
    const freshUntil = Math.min(
      attention.occurredAt + GATEWAY_ALERT_FRESHNESS_MS,
      attention.kind === 'decision'
        ? (attention.expiresAt ?? Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER
    )
    if (freshUntil <= now) {
      return
    }
    const occurrenceEventId = record.attentionEventId ?? eventId
    const intent = GatewayAlertIntentSchema.parse({
      schemaVersion: GATEWAY_SCHEMA_VERSION,
      installationId,
      eventId: occurrenceEventId,
      alertClass: attention.kind === 'decision' ? 'decision' : attention.outcome,
      freshUntil,
      collapseId: occurrenceEventId
    })
    this.db
      .prepare('INSERT OR IGNORE INTO gateway_alert_intents VALUES (?, ?, ?, ?, ?)')
      .run(attention.id, occurrenceEventId, record.revision, freshUntil, JSON.stringify(intent))
  }

  pending(now: number): GatewayPendingAlert[] {
    this.db
      .prepare(
        'UPDATE gateway_alert_intents SET intent = NULL WHERE fresh_until <= ? AND intent IS NOT NULL'
      )
      .run(now)
    return this.db
      .prepare(`SELECT a.sequence, a.intent FROM gateway_alert_intents a
      JOIN gateway_projection p ON p.kind = 'attention' AND p.id = a.occurrence_id
      WHERE a.intent IS NOT NULL
      AND (json_extract(p.record, '$.attention.kind') = 'information'
        OR json_extract(p.record, '$.attention.status') = 'open')
      ORDER BY a.sequence LIMIT 16`)
      .all()
      .map((row) => ({
        sequence: Number(row.sequence),
        intent: GatewayAlertIntentSchema.parse(JSON.parse(String(row.intent)))
      }))
  }

  acknowledge(eventId: string): void {
    this.db
      .prepare('UPDATE gateway_alert_intents SET intent = NULL WHERE event_id = ?')
      .run(eventId)
  }
}
