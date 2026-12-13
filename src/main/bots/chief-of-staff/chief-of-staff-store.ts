import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  ChiefOfStaffDelegation,
  ChiefOfStaffDelegationStatus,
  ChiefOfStaffDelegationType,
  ChiefOfStaffWatermark
} from '../../../shared/bots/chief-of-staff-types'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import {
  configureSqliteDefaults,
  ensureSqliteParentDir
} from '../../sqlite/incremental-auto-vacuum'
import SyncDatabase from '../../sqlite/sync-database'
import {
  boundSeenKeys,
  COS_DEFAULT_LIST_LIMIT,
  COS_DEFAULT_MAX_SEEN_KEYS,
  COS_MAX_LIST_LIMIT,
  COS_SCHEMA_SQL,
  mapDelegationRow,
  OPEN_DELEGATION_STATUSES,
  parseSeenKeys,
  SETTLED_DELEGATION_STATUSES
} from './chief-of-staff-store-schema'

export function defaultChiefOfStaffDbPath(): string {
  return join(getProfileUserDataPath(), 'chief-of-staff.sqlite')
}

export type CreateDelegationInput = {
  id?: string
  cosBotId: string
  targetBotId: string
  targetBotName: string
  targetChatId?: string | null
  targetItemNumber?: number | null
  messageId?: string | null
  delegationType: ChiefOfStaffDelegationType
  subject: string
  briefSummary: string
  status?: ChiefOfStaffDelegationStatus
  now?: number
}

export type DelegationReconcileUpdate = {
  status: ChiefOfStaffDelegationStatus
  targetChatId?: string | null
  targetItemNumber?: number | null
}

/** Durable SQLite store for Chief-of-Staff sweep watermarks and tracked specialist delegations. */
export class ChiefOfStaffStore {
  private readonly db: SyncDatabase

  constructor(dbPath: string = defaultChiefOfStaffDbPath()) {
    ensureSqliteParentDir(dbPath)
    this.db = new SyncDatabase(dbPath)
    configureSqliteDefaults(this.db, dbPath)
    this.db.exec(COS_SCHEMA_SQL)
    hardenSqliteDatabaseFiles(dbPath)
  }

  getWatermark(botId: string): ChiefOfStaffWatermark | null {
    const row = this.db
      .prepare(
        'SELECT bot_id, last_sweep_at, seen_event_keys, updated_at FROM cos_watermarks WHERE bot_id = ?'
      )
      .get(botId) as Record<string, unknown> | undefined
    if (!row) {
      return null
    }
    return {
      botId: String(row.bot_id),
      lastSweepAt: Number(row.last_sweep_at),
      seenEventKeys: parseSeenKeys(row.seen_event_keys),
      updatedAt: Number(row.updated_at)
    }
  }

  advanceWatermark(input: {
    botId: string
    seenKeys?: readonly string[]
    at?: number
    maxSeenKeys?: number
  }): ChiefOfStaffWatermark {
    const now = input.at ?? Date.now()
    const existing = this.getWatermark(input.botId)
    const nextSweepAt = Math.max(existing?.lastSweepAt ?? 0, now)
    const mergedKeys = boundSeenKeys(
      existing?.seenEventKeys ?? [],
      input.seenKeys ?? [],
      input.maxSeenKeys ?? COS_DEFAULT_MAX_SEEN_KEYS
    )
    this.db
      .prepare(
        `INSERT INTO cos_watermarks (bot_id, last_sweep_at, seen_event_keys, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(bot_id) DO UPDATE SET
           last_sweep_at = excluded.last_sweep_at,
           seen_event_keys = excluded.seen_event_keys,
           updated_at = excluded.updated_at`
      )
      .run(input.botId, nextSweepAt, JSON.stringify(mergedKeys), now)
    return {
      botId: input.botId,
      lastSweepAt: nextSweepAt,
      seenEventKeys: mergedKeys,
      updatedAt: now
    }
  }

  resetWatermark(botId: string): boolean {
    const result = this.db.prepare('DELETE FROM cos_watermarks WHERE bot_id = ?').run(botId)
    return Number(result.changes) > 0
  }

  createDelegation(input: CreateDelegationInput): ChiefOfStaffDelegation {
    const now = input.now ?? Date.now()
    const id = input.id ?? `del_${randomUUID().slice(0, 12)}`
    const status: ChiefOfStaffDelegationStatus = input.status ?? 'sent'
    const settledAt = SETTLED_DELEGATION_STATUSES.has(status) ? now : null
    this.db
      .prepare(
        `INSERT INTO cos_delegations (
          id, cos_bot_id, target_bot_id, target_bot_name, target_chat_id,
          target_item_number, message_id, delegation_type, subject, brief_summary,
          status, created_at, updated_at, settled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.cosBotId,
        input.targetBotId,
        input.targetBotName,
        input.targetChatId ?? null,
        input.targetItemNumber ?? null,
        input.messageId ?? null,
        input.delegationType,
        input.subject,
        input.briefSummary,
        status,
        now,
        now,
        settledAt
      )
    return {
      id,
      cosBotId: input.cosBotId,
      targetBotId: input.targetBotId,
      targetBotName: input.targetBotName,
      targetChatId: input.targetChatId ?? null,
      targetItemNumber: input.targetItemNumber ?? null,
      messageId: input.messageId ?? null,
      delegationType: input.delegationType,
      subject: input.subject,
      briefSummary: input.briefSummary,
      status,
      createdAt: now,
      updatedAt: now,
      settledAt
    }
  }

  getDelegation(id: string): ChiefOfStaffDelegation | null {
    const row = this.db.prepare('SELECT * FROM cos_delegations WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? mapDelegationRow(row) : null
  }

  listDelegations(input: {
    cosBotId: string
    status?: ChiefOfStaffDelegationStatus
    limit?: number
  }): ChiefOfStaffDelegation[] {
    const limit = Math.min(Math.max(input.limit ?? COS_DEFAULT_LIST_LIMIT, 1), COS_MAX_LIST_LIMIT)
    const rows = input.status
      ? (this.db
          .prepare(
            `SELECT * FROM cos_delegations
             WHERE cos_bot_id = ? AND status = ?
             ORDER BY updated_at DESC, created_at DESC
             LIMIT ?`
          )
          .all(input.cosBotId, input.status, limit) as Record<string, unknown>[])
      : (this.db
          .prepare(
            `SELECT * FROM cos_delegations
             WHERE cos_bot_id = ?
             ORDER BY updated_at DESC, created_at DESC
             LIMIT ?`
          )
          .all(input.cosBotId, limit) as Record<string, unknown>[])
    return rows.map(mapDelegationRow)
  }

  updateDelegationStatus(input: {
    id: string
    status: ChiefOfStaffDelegationStatus
    targetChatId?: string | null
    targetItemNumber?: number | null
    now?: number
  }): ChiefOfStaffDelegation | null {
    const existing = this.getDelegation(input.id)
    if (!existing) {
      return null
    }
    const now = input.now ?? Date.now()
    const settledAt = SETTLED_DELEGATION_STATUSES.has(input.status)
      ? (existing.settledAt ?? now)
      : null
    const targetChatId =
      input.targetChatId !== undefined ? input.targetChatId : existing.targetChatId
    const targetItemNumber =
      input.targetItemNumber !== undefined ? input.targetItemNumber : existing.targetItemNumber
    this.db
      .prepare(
        `UPDATE cos_delegations
         SET status = ?, target_chat_id = ?, target_item_number = ?, updated_at = ?, settled_at = ?
         WHERE id = ?`
      )
      .run(input.status, targetChatId, targetItemNumber, now, settledAt, input.id)
    return {
      ...existing,
      status: input.status,
      targetChatId,
      targetItemNumber,
      updatedAt: now,
      settledAt
    }
  }

  /** Reconciles open delegations against live target bot/item/message states. */
  reconcileDelegations(
    cosBotId: string,
    resolver: (delegation: ChiefOfStaffDelegation) => DelegationReconcileUpdate | null,
    now = Date.now()
  ): ChiefOfStaffDelegation[] {
    const openRows = this.db
      .prepare(
        `SELECT * FROM cos_delegations
         WHERE cos_bot_id = ? AND status IN (?, ?, ?)
         ORDER BY updated_at DESC`
      )
      .all(cosBotId, ...OPEN_DELEGATION_STATUSES) as Record<string, unknown>[]
    const updated: ChiefOfStaffDelegation[] = []
    for (const row of openRows) {
      const delegation = mapDelegationRow(row)
      const next = resolver(delegation)
      if (!next) {
        continue
      }
      const changed =
        next.status !== delegation.status ||
        (next.targetChatId !== undefined && next.targetChatId !== delegation.targetChatId) ||
        (next.targetItemNumber !== undefined &&
          next.targetItemNumber !== delegation.targetItemNumber)
      if (changed) {
        const saved = this.updateDelegationStatus({
          id: delegation.id,
          status: next.status,
          targetChatId: next.targetChatId,
          targetItemNumber: next.targetItemNumber,
          now
        })
        if (saved) {
          updated.push(saved)
        }
      }
    }
    return updated
  }

  deleteBotData(botId: string): void {
    this.db.prepare('DELETE FROM cos_watermarks WHERE bot_id = ?').run(botId)
    this.db.prepare('DELETE FROM cos_delegations WHERE cos_bot_id = ?').run(botId)
  }

  close(): void {
    this.db.close()
  }
}
