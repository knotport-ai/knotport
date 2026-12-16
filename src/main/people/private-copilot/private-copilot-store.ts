// Account-isolated SQLite store for Group/People Private Copilot configs, dedupe ledger,
// private suggestions, private task links, notifications, and daily cost budget.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ConversationIdSchema,
  type ConversationId
} from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { PrivateCopilotConversationConfig } from '../../../shared/conversations/private-copilot'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import { ensureIncrementalAutoVacuum } from '../../sqlite/incremental-auto-vacuum'
import SyncDatabase from '../../sqlite/sync-database'
import { PrivateCopilotStoreRecords } from './private-copilot-store-records'
import { mapConfigRow, PRIVATE_COPILOT_DDL } from './private-copilot-store-rows'

export function privateCopilotStoreFile(profilePath: string, accountId: AccountId): string {
  const digest = createHash('sha256').update(accountId).digest('hex')
  return join(profilePath, `private-copilot-${digest}.sqlite`)
}

export function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

export class PrivateCopilotStore extends PrivateCopilotStoreRecords {
  private disposed = false

  private constructor(db: SyncDatabase) {
    super(db)
  }

  static open(path: string): PrivateCopilotStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    try {
      ensureIncrementalAutoVacuum(db, { allowVacuumConversion: false })
      db.pragma('busy_timeout = 5000')
      if (path !== ':memory:') {
        db.pragma('journal_mode = WAL')
      }
      db.exec(PRIVATE_COPILOT_DDL)
      if (path !== ':memory:') {
        hardenSqliteDatabaseFiles(path)
      }
      return new PrivateCopilotStore(db)
    } catch (error) {
      db.close()
      throw error
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.db.close()
  }

  getConfig(conversationId: ConversationId): PrivateCopilotConversationConfig | null {
    const row = this.db
      .prepare('SELECT * FROM copilot_configs WHERE conversation_id = ?')
      .get(conversationId)
    return row ? mapConfigRow(row) : null
  }

  listConfigs(): PrivateCopilotConversationConfig[] {
    return this.db.prepare('SELECT * FROM copilot_configs').all().map(mapConfigRow)
  }

  upsertConfig(config: PrivateCopilotConversationConfig): void {
    this.db
      .prepare(
        `INSERT INTO copilot_configs (
          conversation_id, enabled, paused, preferred_bot_id,
          enabled_at_seq, enabled_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(conversation_id) DO UPDATE SET
          enabled = excluded.enabled,
          paused = excluded.paused,
          preferred_bot_id = excluded.preferred_bot_id,
          enabled_at_seq = excluded.enabled_at_seq,
          enabled_at_ms = excluded.enabled_at_ms,
          updated_at_ms = excluded.updated_at_ms`
      )
      .run(
        config.conversationId,
        config.enabled ? 1 : 0,
        config.paused ? 1 : 0,
        config.preferredBotId,
        config.enabledAtSequence,
        config.enabledAtMs,
        config.updatedAtMs
      )
  }

  /**
   * Atomically claims a message for evaluation so duplicate deliveries, reconnects,
   * or history replays produce at most one evaluation and suggestion.
   */
  claimMessage(args: {
    conversationId: ConversationId
    sourceMessageKey: string
    serverId: string | null
    clientId: string
    serverSeq: number | null
    nowMs: number
  }): boolean {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.db
        .prepare(
          `SELECT 1 FROM processed_messages
           WHERE conversation_id = ?
             AND (
               source_message_key = ?
               OR (? IS NOT NULL AND server_id = ?)
               OR client_id = ?
               OR (? IS NOT NULL AND server_seq = ?)
             )
           LIMIT 1`
        )
        .get(
          args.conversationId,
          args.sourceMessageKey,
          args.serverId,
          args.serverId,
          args.clientId,
          args.serverSeq,
          args.serverSeq
        )
      if (existing) {
        this.db.exec('COMMIT')
        return false
      }
      this.db
        .prepare(
          `INSERT INTO processed_messages (
            conversation_id, source_message_key, server_id, client_id,
            server_seq, outcome, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, 'claimed', ?)`
        )
        .run(
          args.conversationId,
          args.sourceMessageKey,
          args.serverId,
          args.clientId,
          args.serverSeq,
          args.nowMs
        )
      this.db.exec('COMMIT')
      return true
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }

  markMessageOutcome(
    conversationId: ConversationId,
    sourceMessageKey: string,
    outcome: 'suggested' | 'skipped' | 'aborted' | 'failed'
  ): void {
    this.db
      .prepare(
        `UPDATE processed_messages SET outcome = ?
         WHERE conversation_id = ? AND source_message_key = ?`
      )
      .run(outcome, conversationId, sourceMessageKey)
  }

  getDailySpend(dayKey: string, conversationId?: ConversationId): {
    evalCount: number
    spentMicroUsd: number
  } {
    const row = conversationId
      ? this.db
          .prepare(
            `SELECT COALESCE(eval_count, 0) AS eval_count, COALESCE(spent_micro_usd, 0) AS spent_micro_usd
             FROM budget_ledger WHERE day_key = ? AND conversation_id = ?`
          )
          .get(dayKey, conversationId)
      : this.db
          .prepare(
            `SELECT COALESCE(SUM(eval_count), 0) AS eval_count, COALESCE(SUM(spent_micro_usd), 0) AS spent_micro_usd
             FROM budget_ledger WHERE day_key = ?`
          )
          .get(dayKey)
    return {
      evalCount: typeof row?.eval_count === 'number' ? row.eval_count : 0,
      spentMicroUsd: typeof row?.spent_micro_usd === 'number' ? row.spent_micro_usd : 0
    }
  }

  recordSpend(dayKey: string, conversationId: ConversationId, costMicroUsd: number): void {
    const cost = Math.max(0, Math.round(costMicroUsd))
    this.db
      .prepare(
        `INSERT INTO budget_ledger (day_key, conversation_id, eval_count, spent_micro_usd)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(day_key, conversation_id) DO UPDATE SET
           eval_count = eval_count + 1,
           spent_micro_usd = spent_micro_usd + excluded.spent_micro_usd`
      )
      .run(dayKey, conversationId, cost)
  }

  listKnownConversationIds(): ConversationId[] {
    const rows = this.db
      .prepare(
        `SELECT conversation_id FROM copilot_configs
         UNION SELECT DISTINCT conversation_id FROM private_suggestions
         UNION SELECT DISTINCT conversation_id FROM private_tasks`
      )
      .all()
    const ids: ConversationId[] = []
    for (const row of rows) {
      if (typeof row.conversation_id === 'string') {
        ids.push(ConversationIdSchema.parse(row.conversation_id))
      }
    }
    return ids
  }
}
