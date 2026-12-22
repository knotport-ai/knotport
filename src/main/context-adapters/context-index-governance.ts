import type { SQLInputValue } from 'node:sqlite'
import type {
  ContextAuditRecord,
  WriteApprovalRequest,
  WriteApprovalStatus
} from '../../shared/context-adapters/types'
import type SyncDatabase from '../sqlite/sync-database'
import {
  ApprovalRowSchema,
  AuditRowSchema,
  mapApprovalRow,
  mapAuditRow,
  replayJson
} from './context-index-schema'

export type ApprovalResolutionDetails = {
  rejectionReason?: string
  executionResult?: Record<string, unknown>
  executionError?: string
}

/** Persists audit logs and write approval requests in the context SQLite DB. */
export class ContextIndexGovernanceStore {
  constructor(private readonly db: SyncDatabase) {
    this.ensureColumns('write_approval_requests', [
      ['expires_at', 'INTEGER'],
      ['rejection_reason', 'TEXT'],
      ['execution_result_json', 'TEXT'],
      ['execution_error', 'TEXT'],
      ['principal_type', "TEXT NOT NULL DEFAULT 'bot'"],
      ['requester_label', 'TEXT'],
      ['replay_json', 'TEXT'],
      ['digest', 'TEXT'],
      ['origin_session_id', 'TEXT']
    ])
    this.ensureColumns('context_audit_log', [['principal_type', "TEXT NOT NULL DEFAULT 'bot'"]])
  }

  /** New columns are only added, so an older Knotport opening the same file keeps working. */
  private ensureColumns(table: string, columns: readonly (readonly [string, string])[]): void {
    const existing = new Set<string>()
    for (const row of this.db.prepare(`PRAGMA table_info(${table})`).all()) {
      if (row && typeof row === 'object' && 'name' in row && typeof row.name === 'string') {
        existing.add(row.name)
      }
    }
    for (const [column, columnType] of columns) {
      if (!existing.has(column)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${columnType}`)
      }
    }
  }

  recordAudit(record: ContextAuditRecord): void {
    this.db
      .prepare(
        `INSERT INTO context_audit_log (
           id, timestamp, bot_id, connector_id, operation, decision, reason, caller_is_owner,
           purpose, principal_type
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.timestamp,
        record.botId,
        String(record.connectorId),
        record.operation,
        record.decision,
        record.reason,
        record.callerIsOwner ? 1 : 0,
        record.purpose ?? null,
        record.principalType ?? 'bot'
      )
  }

  listAuditLogs(botId?: string, limit = 50): ContextAuditRecord[] {
    const rows = botId
      ? this.db
          .prepare(
            'SELECT * FROM context_audit_log WHERE bot_id = ? ORDER BY timestamp DESC, rowid DESC LIMIT ?'
          )
          .all(botId, limit)
      : this.db
          .prepare('SELECT * FROM context_audit_log ORDER BY timestamp DESC, rowid DESC LIMIT ?')
          .all(limit)
    const records: ContextAuditRecord[] = []
    for (const raw of rows) {
      const parsed = AuditRowSchema.safeParse(raw)
      if (parsed.success) {
        records.push(mapAuditRow(parsed.data))
      }
    }
    return records
  }

  saveApprovalRequest(request: WriteApprovalRequest): void {
    this.db
      .prepare(
        `INSERT INTO write_approval_requests (
           id, bot_id, connector_id, account_id, action, payload_json, summary,
           idempotency_key, status, created_at, expires_at, resolved_at,
           rejection_reason, execution_result_json, execution_error,
           principal_type, requester_label, replay_json, digest, origin_session_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        request.id,
        request.botId,
        String(request.connectorId),
        request.accountId ?? null,
        request.action,
        JSON.stringify(request.payload),
        request.summary,
        request.idempotencyKey ?? null,
        request.status,
        request.createdAt,
        request.expiresAt ?? null,
        request.resolvedAt ?? null,
        request.rejectionReason ?? null,
        request.executionResult ? JSON.stringify(request.executionResult) : null,
        request.executionError ?? null,
        request.principalType ?? 'bot',
        request.requesterLabel ?? null,
        request.replay ? replayJson(request.replay) : null,
        request.digest ?? null,
        request.originSessionId ?? null
      )
  }

  /** The principal's request still waiting for the owner to approve these exact bytes. */
  findPendingApproval(
    principalKey: string,
    digest: string,
    now: number
  ): WriteApprovalRequest | null {
    const raw = this.db
      .prepare(
        `SELECT * FROM write_approval_requests
         WHERE bot_id = ? AND digest = ? AND status = 'pending'
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(principalKey, digest, now)
    const parsed = ApprovalRowSchema.safeParse(raw)
    return parsed.success ? mapApprovalRow(parsed.data) : null
  }

  getApprovalRequest(id: string): WriteApprovalRequest | null {
    const raw = this.db.prepare('SELECT * FROM write_approval_requests WHERE id = ?').get(id)
    const parsed = ApprovalRowSchema.safeParse(raw)
    return parsed.success ? mapApprovalRow(parsed.data) : null
  }

  listApprovalRequests(botId?: string, status?: WriteApprovalStatus): WriteApprovalRequest[] {
    const conditions: string[] = []
    const params: SQLInputValue[] = []
    if (botId) {
      conditions.push('bot_id = ?')
      params.push(botId)
    }
    if (status) {
      conditions.push('status = ?')
      params.push(status)
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM write_approval_requests ${whereClause} ORDER BY created_at DESC`)
      .all(...params)
    const records: WriteApprovalRequest[] = []
    for (const raw of rows) {
      const parsed = ApprovalRowSchema.safeParse(raw)
      if (parsed.success) {
        records.push(mapApprovalRow(parsed.data))
      }
    }
    return records
  }

  resolveApprovalRequest(
    id: string,
    status: Exclude<WriteApprovalStatus, 'pending'>,
    resolvedAt: number = Date.now(),
    details?: {
      rejectionReason?: string
      executionResult?: Record<string, unknown>
      executionError?: string
    }
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE write_approval_requests
         SET status = ?, resolved_at = ?, rejection_reason = ?, execution_result_json = ?, execution_error = ?
         WHERE id = ?`
      )
      .run(
        status,
        resolvedAt,
        details?.rejectionReason ?? null,
        details?.executionResult ? JSON.stringify(details.executionResult) : null,
        details?.executionError ?? null,
        id
      )
    return Number(result.changes) > 0
  }

  transitionApprovalStatus(
    id: string,
    fromStatus: WriteApprovalStatus,
    toStatus: WriteApprovalStatus,
    resolvedAt?: number
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE write_approval_requests
         SET status = ?, resolved_at = COALESCE(?, resolved_at)
         WHERE id = ? AND status = ?`
      )
      .run(toStatus, resolvedAt ?? null, id, fromStatus)
    return Number(result.changes) > 0
  }
}
