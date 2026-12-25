import { settleStartedTask, projectChatReply } from './gateway-started-task-replies'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  GATEWAY_INITIAL_AUTHORITY_EPOCH,
  GATEWAY_SCHEMA_VERSION,
  GatewayCursorSchema,
  GatewayEventSchema,
  GatewayRecordSchema,
  GatewayTaskSchema,
  type GatewayAttention,
  type GatewayChange,
  type GatewayCursor,
  type GatewayEventFrame,
  type GatewaySnapshot,
  type GatewayTask
} from '../../../shared/gateway/gateway-v1'
import Database from '../../sqlite/sync-database'
import { gatewayShadowSchema } from './gateway-shadow-schema'
import { GatewayAlertOutbox } from './gateway-alert-outbox'
import type { GatewayShadowScope } from './gateway-shadow'
import {
  GatewayCommandLedger,
  commandReceiptChange,
  type GatewayCommandClaim,
  type GatewayCommandFinish,
  type GatewayStartedTask
} from './gateway-command-ledger'

export type GatewayFact =
  | { kind: 'task'; task: GatewayTask }
  /** `alert: false`: listed like any other, but it never wakes a phone. */
  | { kind: 'attention'; attention: GatewayAttention; alert?: false }

/** A fact as the projection keeps it: whether it may alert is asked once, as it is written. */
function recorded(fact: GatewayFact): GatewayFact {
  return fact.kind === 'task' ? fact : { kind: 'attention', attention: fact.attention }
}

function factKey(fact: GatewayFact): string {
  return JSON.stringify([fact.kind, fact.kind === 'task' ? fact.task.id : fact.attention.id])
}

export class GatewayShadowStore {
  private readonly db: Database
  private readonly commands: GatewayCommandLedger
  readonly alerts: GatewayAlertOutbox
  readonly sourceGatewayId: string

  constructor(
    path: string,
    private readonly eventLimit = 4096,
    private readonly alertsEnabled = false
  ) {
    if (!Number.isSafeInteger(eventLimit) || eventLimit < 1) {
      throw new Error('Gateway event retention must be positive')
    }
    this.db = new Database(path, { timeout: 0 })
    try {
      this.db.exec('PRAGMA synchronous = FULL')
      this.db.exec(gatewayShadowSchema)
      this.commands = new GatewayCommandLedger(this.db)
      this.alerts = new GatewayAlertOutbox(this.db)
      this.db
        .prepare('INSERT OR IGNORE INTO gateway_meta (singleton, gateway_id) VALUES (1, ?)')
        .run(randomUUID())
      this.sourceGatewayId = String(
        this.db.prepare('SELECT gateway_id FROM gateway_meta WHERE singleton = 1').get()?.gateway_id
      )
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close(): void {
    this.db.close()
  }

  claimCommand(input: GatewayCommandClaim) {
    return this.transaction('BEGIN IMMEDIATE', () => {
      const result = this.commands.claim(input)
      if (result.changed && !result.acquired) {
        this.append(this.head() + 1, commandReceiptChange(result.receipt))
      }
      return result
    })
  }

  finishCommand(input: GatewayCommandFinish) {
    return this.transaction('BEGIN IMMEDIATE', () => {
      const receipt = this.commands.finish(input, (change, id) =>
        this.append(this.head() + 1, change, id)
      )
      if (input.publishReceipt) {
        this.append(this.head() + 1, commandReceiptChange(receipt))
      }
      if (receipt.status === 'applied' && input.startedTask) {
        const { sessionId, clientMessageId, fingerprint, task } = input.startedTask
        this.db
          .prepare(`INSERT INTO gateway_started_tasks (session_id, client_message_id, fingerprint, task)
          VALUES (?, ?, ?, ?)`)
          .run(sessionId, clientMessageId, fingerprint, JSON.stringify(task))
        this.db
          .prepare('INSERT INTO gateway_task_audience (session_id,audience) VALUES (?,?)')
          .run(sessionId, input.principalId)
        this.put('startedTask', { kind: 'task', task })
      }
      return receipt
    })
  }

  decisionResolution(id: string) {
    return this.commands.resolution(id)
  }

  tracksSession(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM gateway_started_tasks WHERE session_id = ?').get(id)
  }

  runningTasks(): GatewayStartedTask[] {
    this.commands.pruneCancellationMarkers(Date.now())
    return this.db
      .prepare(`SELECT * FROM gateway_started_tasks WHERE settled = 0
      ORDER BY rowid`)
      .all()
      .map((row) => ({
        sessionId: String(row.session_id),
        clientMessageId: String(row.client_message_id),
        fingerprint: String(row.fingerprint),
        task: GatewayTaskSchema.parse(JSON.parse(String(row.task)))
      }))
  }

  settleTask(sessionId: string, status: 'completed' | 'failed' | 'cancelled', at: number): void {
    this.transaction('BEGIN IMMEDIATE', () => {
      settleStartedTask(this.db, sessionId, status, at, (fact) => this.put('startedTask', fact))
    })
  }

  // Reconcile only a complete read of a source. A failed source read never deletes its records.
  reconcile(
    scope: GatewayShadowScope,
    facts: readonly GatewayFact[],
    audience: string | null = null
  ): void {
    this.transaction('BEGIN IMMEDIATE', () => {
      const prior = new Map(
        this.db
          .prepare('SELECT record FROM gateway_projection WHERE scope = ?')
          .all(scope)
          .map((row) => {
            const record = GatewayRecordSchema.parse(JSON.parse(String(row.record)))
            const fact: GatewayFact =
              record.kind === 'task'
                ? { kind: 'task', task: record.task }
                : { kind: 'attention', attention: record.attention }
            return [factKey(fact), fact] as const
          })
      )
      const current = new Map(
        facts
          .filter(
            (fact) =>
              scope !== 'botChats' ||
              !projectChatReply(this.db, (reply) => this.put('startedTask', reply), fact)
          )
          .map((fact) => [factKey(fact), fact])
      )
      for (const key of [...new Set([...current.keys(), ...prior.keys()])].sort()) {
        const before = prior.get(key)
        const after = current.get(key)
        if (after && !isDeepStrictEqual(before, recorded(after))) {
          this.put(scope, after, audience)
        } else if (before && !after) {
          this.remove(
            scope,
            before.kind,
            before.kind === 'task' ? before.task.id : before.attention.id
          )
        }
      }
    })
  }

  // Live-only sources supply an immutable occurrence id. Retain its receipt after event and inbox
  // eviction so a replayed hook cannot create a fresh alert.
  recordInformation(
    attention: Extract<GatewayAttention, { kind: 'information' }>,
    audience: string | null = null
  ): void {
    this.transaction('BEGIN IMMEDIATE', () => {
      if (this.db.prepare('SELECT 1 FROM gateway_occurrences WHERE id = ?').get(attention.id)) {
        return
      }
      this.put('news', { kind: 'attention', attention }, audience)
      const evicted = this.db
        .prepare(`SELECT id FROM gateway_projection WHERE scope = 'news'
          ORDER BY json_extract(record, '$.revision') DESC LIMIT -1 OFFSET 256`)
        .all()
      for (const row of evicted) {
        this.remove('news', 'attention', String(row.id))
      }
    })
  }

  snapshot(): GatewaySnapshot {
    return this.transaction('BEGIN', () => ({
      cursor: this.cursor(this.head()),
      authorityEpoch: GATEWAY_INITIAL_AUTHORITY_EPOCH,
      records: this.db
        .prepare('SELECT record FROM gateway_projection ORDER BY scope, kind, id')
        .all()
        .map((row) => GatewayRecordSchema.parse(JSON.parse(String(row.record))))
    }))
  }

  eventsAfter(after: GatewayCursor): GatewayEventFrame[] {
    return this.transaction('BEGIN', () => {
      const cursor = this.cursor(this.head())
      const parsed = GatewayCursorSchema.safeParse(after)
      if (
        !parsed.success ||
        after.sourceGatewayId !== this.sourceGatewayId ||
        after.sequence > cursor.sequence
      ) {
        return [{ type: 'reset', reason: 'invalidCursor', cursor }]
      }
      if (after.sequence < Math.max(0, cursor.sequence - this.eventLimit)) {
        return [{ type: 'reset', reason: 'cursorExpired', cursor }]
      }
      const rows = this.db
        .prepare('SELECT * FROM gateway_events WHERE sequence > ? ORDER BY sequence LIMIT 128')
        .all(after.sequence)
      if (
        (rows.length === 0 && after.sequence < cursor.sequence) ||
        rows.some((row, index) => Number(row.sequence) !== after.sequence + index + 1)
      ) {
        return [{ type: 'reset', reason: 'historyGap', cursor }]
      }
      return rows.map((row) => ({
        type: 'event',
        event: GatewayEventSchema.parse({
          ...this.cursor(Number(row.sequence)),
          eventId: row.event_id,
          authorityEpoch: GATEWAY_INITIAL_AUTHORITY_EPOCH,
          change: JSON.parse(String(row.change))
        })
      }))
    })
  }

  private put(
    scope: GatewayShadowScope | 'news' | 'startedTask',
    fact: GatewayFact,
    audience: string | null = null
  ): void {
    const id = fact.kind === 'task' ? fact.task.id : fact.attention.id
    const sequence = this.head() + 1
    const eventId = randomUUID()
    // An attention's alert id survives revisions, temporary removals, and history pruning.
    // Every projection update still has its own ordered envelope id.
    const attentionIdentity = fact.kind === 'attention' ? this.attentionIdentity(id, eventId) : {}
    const record = GatewayRecordSchema.parse({
      ...recorded(fact),
      ...attentionIdentity,
      revision: sequence
    })
    this.db
      .prepare(`INSERT INTO gateway_projection (scope, kind, id, record) VALUES (?, ?, ?, ?)
        ON CONFLICT (scope, kind, id) DO UPDATE SET record = excluded.record`)
      .run(scope, record.kind, id, JSON.stringify(record))
    this.append(sequence, { type: 'upsert', record }, eventId)
    if (this.alertsEnabled && !(fact.kind === 'attention' && fact.alert === false)) {
      this.alerts.enqueue(
        this.sourceGatewayId,
        eventId,
        record,
        Date.now(),
        audience,
        scope === 'startedTask'
      )
    }
  }

  private attentionIdentity(id: string, eventId: string): { attentionEventId: string } {
    this.db
      .prepare('INSERT OR IGNORE INTO gateway_occurrences (id, event_id) VALUES (?, ?)')
      .run(id, eventId)
    const row = this.db.prepare('SELECT event_id FROM gateway_occurrences WHERE id = ?').get(id)
    return { attentionEventId: String(row?.event_id) }
  }

  private remove(scope: GatewayShadowScope | 'news', kind: GatewayFact['kind'], id: string): void {
    this.db
      .prepare('DELETE FROM gateway_projection WHERE scope = ? AND kind = ? AND id = ?')
      .run(scope, kind, id)
    this.append(this.head() + 1, { type: 'remove', kind, id })
  }

  private append(sequence: number, change: GatewayChange, eventId: string = randomUUID()): void {
    this.db
      .prepare('INSERT INTO gateway_events (sequence, event_id, change) VALUES (?, ?, ?)')
      .run(sequence, eventId, JSON.stringify(change))
    this.db.prepare('UPDATE gateway_meta SET sequence = ? WHERE singleton = 1').run(sequence)
    this.db
      .prepare('DELETE FROM gateway_events WHERE sequence <= ?')
      .run(sequence - this.eventLimit)
  }

  private cursor(sequence: number): GatewayCursor {
    return {
      schemaVersion: GATEWAY_SCHEMA_VERSION,
      sourceGatewayId: this.sourceGatewayId,
      sequence
    }
  }

  private head(): number {
    return Number(
      this.db.prepare('SELECT sequence FROM gateway_meta WHERE singleton = 1').get()?.sequence
    )
  }

  private transaction<T>(begin: 'BEGIN' | 'BEGIN IMMEDIATE', run: () => T): T {
    this.db.exec(begin)
    try {
      const value = run()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
