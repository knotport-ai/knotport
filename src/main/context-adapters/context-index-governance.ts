import type { SQLInputValue } from 'node:sqlite'
import { normalizeAllowedGitHubRepos } from '../../shared/context-adapters/permission-policy'
import type {
  BotConnectorPermissionMode,
  BotConnectorPermissionRecord,
  ContextAuditRecord,
  ContextConnectorId,
  WriteApprovalRequest,
  WriteApprovalStatus
} from '../../shared/context-adapters/types'
import type SyncDatabase from '../sqlite/sync-database'
import {
  ApprovalRowSchema,
  AuditRowSchema,
  mapApprovalRow,
  mapAuditRow,
  mapPermissionRow,
  parseJsonStringArray,
  PermissionModeRowSchema,
  PermissionRowSchema
} from './context-index-schema'

export type ApprovalResolutionDetails = {
  rejectionReason?: string
  executionResult?: Record<string, unknown>
  executionError?: string
}

/** Persists per-bot permissions, audit logs, and write approval requests in the context SQLite DB. */
export class ContextIndexGovernanceStore {
  constructor(private readonly db: SyncDatabase) {
    this.ensureApprovalRequestColumns()
    this.ensurePermissionColumns()
  }

  private ensurePermissionColumns(): void {
    const rows = this.db.prepare('PRAGMA table_info(bot_connector_permissions)').all()
    const existing = new Set<string>()
    for (const row of rows) {
      if (row && typeof row === 'object' && 'name' in row && typeof row.name === 'string') {
        existing.add(row.name)
      }
    }
    if (!existing.has('allowed_repos_json')) {
      this.db.exec('ALTER TABLE bot_connector_permissions ADD COLUMN allowed_repos_json TEXT')
    }
  }

  private ensureApprovalRequestColumns(): void {
    const rows = this.db.prepare('PRAGMA table_info(write_approval_requests)').all()
    const existing = new Set<string>()
    for (const row of rows) {
      if (row && typeof row === 'object' && 'name' in row && typeof row.name === 'string') {
        existing.add(row.name)
      }
    }
    const migrations: readonly (readonly [string, string])[] = [
      ['expires_at', 'INTEGER'],
      ['rejection_reason', 'TEXT'],
      ['execution_result_json', 'TEXT'],
      ['execution_error', 'TEXT']
    ]
    for (const [column, columnType] of migrations) {
      if (!existing.has(column)) {
        this.db.exec(`ALTER TABLE write_approval_requests ADD COLUMN ${column} ${columnType}`)
      }
    }
  }

  getBotPermission(botId: string, connectorId: ContextConnectorId): BotConnectorPermissionMode {
    return this.getBotPermissionConfig(botId, connectorId).mode
  }

  getBotPermissionConfig(
    botId: string,
    connectorId: ContextConnectorId
  ): { mode: BotConnectorPermissionMode; allowedRepos?: string[] } {
    return this.findBotPermissionConfig(botId, connectorId) ?? { mode: 'off' }
  }

  /** Returns the persisted row when explicitly configured for `(botId, connectorId)`, or `null` if unset. */
  findBotPermissionConfig(
    botId: string,
    connectorId: ContextConnectorId
  ): { mode: BotConnectorPermissionMode; allowedRepos?: string[] } | null {
    const raw = this.db
      .prepare(
        'SELECT mode, allowed_repos_json FROM bot_connector_permissions WHERE bot_id = ? AND connector_id = ?'
      )
      .get(botId, String(connectorId))
    const parsed = PermissionModeRowSchema.safeParse(raw)
    if (!parsed.success) {
      return null
    }
    const allowedRepos =
      parsed.data.allowed_repos_json !== null && parsed.data.allowed_repos_json !== undefined
        ? normalizeAllowedGitHubRepos(parseJsonStringArray(parsed.data.allowed_repos_json))
        : undefined
    return {
      mode: parsed.data.mode,
      ...(allowedRepos !== undefined ? { allowedRepos } : {})
    }
  }

  getBotPermissions(botId: string): BotConnectorPermissionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM bot_connector_permissions WHERE bot_id = ? ORDER BY connector_id ASC')
      .all(botId)
    const records: BotConnectorPermissionRecord[] = []
    for (const raw of rows) {
      const parsed = PermissionRowSchema.safeParse(raw)
      if (parsed.success) {
        records.push(mapPermissionRow(parsed.data))
      }
    }
    return records
  }

  setBotPermission(
    botId: string,
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode,
    updatedAt: number = Date.now(),
    options?: { allowedRepos?: readonly string[] }
  ): BotConnectorPermissionRecord {
    const normalizedAllowedRepos =
      options?.allowedRepos !== undefined
        ? normalizeAllowedGitHubRepos(options.allowedRepos)
        : undefined
    const allowedReposJson =
      normalizedAllowedRepos !== undefined ? JSON.stringify(normalizedAllowedRepos) : null
    this.db
      .prepare(
        `INSERT INTO bot_connector_permissions (bot_id, connector_id, mode, allowed_repos_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bot_id, connector_id) DO UPDATE SET
           mode = excluded.mode,
           allowed_repos_json = COALESCE(excluded.allowed_repos_json, bot_connector_permissions.allowed_repos_json),
           updated_at = excluded.updated_at`
      )
      .run(botId, String(connectorId), mode, allowedReposJson, updatedAt)
    const persisted = this.getBotPermissionConfig(botId, connectorId)
    return {
      botId,
      connectorId,
      mode: persisted.mode,
      ...(persisted.allowedRepos !== undefined ? { allowedRepos: persisted.allowedRepos } : {}),
      updatedAt
    }
  }

  recordAudit(record: ContextAuditRecord): void {
    this.db
      .prepare(
        `INSERT INTO context_audit_log (
           id, timestamp, bot_id, connector_id, operation, decision, reason, caller_is_owner, purpose
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        record.purpose ?? null
      )
  }

  listAuditLogs(botId?: string, limit = 50): ContextAuditRecord[] {
    const rows = botId
      ? this.db
          .prepare(
            'SELECT * FROM context_audit_log WHERE bot_id = ? ORDER BY timestamp DESC LIMIT ?'
          )
          .all(botId, limit)
      : this.db
          .prepare('SELECT * FROM context_audit_log ORDER BY timestamp DESC LIMIT ?')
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
           rejection_reason, execution_result_json, execution_error
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        request.executionError ?? null
      )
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
