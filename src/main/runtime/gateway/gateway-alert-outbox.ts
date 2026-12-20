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
    // Existing rows lack an audience. Leave them unclaimed until expiry.
    if (
      !db
        .prepare('PRAGMA table_info(gateway_alert_intents)')
        .all()
        .some((row) => row.name === 'audience')
    ) {
      db.exec('ALTER TABLE gateway_alert_intents ADD COLUMN audience TEXT')
    }
    db.exec(
      'CREATE TABLE IF NOT EXISTS gateway_task_audience (session_id TEXT PRIMARY KEY, audience TEXT NOT NULL)'
    )
  }

  enqueue(
    installationId: string,
    eventId: string,
    record: GatewayRecord,
    now: number,
    audience: string | null,
    startedTask = false
  ): void {
    if (record.kind !== 'attention') {
      return
    }
    const { attention } = record
    if (startedTask && attention.kind === 'information') {
      const sessionId = attention.taskId?.slice('gateway-task:'.length)
      const row = sessionId
        ? this.db
            .prepare('SELECT audience FROM gateway_task_audience WHERE session_id=?')
            .get(sessionId)
        : undefined
      audience = typeof row?.audience === 'string' ? row.audience : null
    }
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
      .prepare(
        'INSERT OR IGNORE INTO gateway_alert_intents (occurrence_id,event_id,sequence,fresh_until,intent,audience) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        attention.id,
        occurrenceEventId,
        record.revision,
        freshUntil,
        JSON.stringify(intent),
        audience
      )
  }

  pending(now: number, audience: string): GatewayPendingAlert[] {
    this.db
      .prepare(
        'UPDATE gateway_alert_intents SET intent = NULL WHERE fresh_until <= ? AND intent IS NOT NULL'
      )
      .run(now)
    return this.db
      .prepare(`SELECT a.sequence, a.intent FROM gateway_alert_intents a
      JOIN gateway_projection p ON p.kind = 'attention' AND p.id = a.occurrence_id
      WHERE a.intent IS NOT NULL AND a.audience = ?
      AND (json_extract(p.record, '$.attention.kind') = 'information'
        OR json_extract(p.record, '$.attention.status') = 'open')
      ORDER BY a.sequence LIMIT 16`)
      .all(audience)
      .map((row) => ({
        sequence: Number(row.sequence),
        intent: GatewayAlertIntentSchema.parse(JSON.parse(String(row.intent)))
      }))
  }

  acknowledge(eventId: string, audience: string): void {
    this.db
      .prepare('UPDATE gateway_alert_intents SET intent = NULL WHERE event_id = ? AND audience = ?')
      .run(eventId, audience)
  }
}
