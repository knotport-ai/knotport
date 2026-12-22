import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  BotConnectorPermissionMode,
  BotConnectorPermissionRecord,
  ContextAuditRecord,
  ContextConnectorId,
  ContextItem,
  ContextQuery,
  WriteApprovalRequest,
  WriteApprovalStatus
} from '../../shared/context-adapters/types'
import { ExternalClientStore } from '../mcp-hub/external-client-store'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import { configureSqliteDefaults, ensureSqliteParentDir } from '../sqlite/incremental-auto-vacuum'
import SyncDatabase from '../sqlite/sync-database'
import { CONNECTOR_GRANT_SCHEMA_SQL } from './connector-grant-schema'
import { ConnectorGrantStore, toPermissionRecord } from './connector-grant-store'
import {
  ContextIndexGovernanceStore,
  type ApprovalResolutionDetails
} from './context-index-governance'
import {
  buildFtsMatchQuery,
  buildSearchFilters,
  CONTEXT_INDEX_SCHEMA_SQL,
  ContextItemRowSchema,
  mapItemRow,
  SyncCursorRowSchema
} from './context-index-schema'

export type ContextSyncCursorRecord = {
  connectorId: ContextConnectorId
  accountId: string
  cursor: string | null
  lastSyncedAt: number | null
  lastError: string | null
}

export type ContextSearchHit = {
  item: ContextItem
  score: number
}

const DEFAULT_SEARCH_LIMIT = 20
const MAX_SEARCH_LIMIT = 100

export function defaultContextIndexDbPath(): string {
  return join(homedir(), '.knotport', 'context-index', 'context.sqlite')
}

export class ContextIndexDb {
  private readonly db: SyncDatabase
  private readonly governance: ContextIndexGovernanceStore
  /** Every connector grant on this host, for bots and external clients alike. */
  readonly grants: ConnectorGrantStore
  /** The agents outside Knotport attached to this host. */
  readonly externalClients: ExternalClientStore

  constructor(dbPath: string = defaultContextIndexDbPath()) {
    ensureSqliteParentDir(dbPath)
    this.db = new SyncDatabase(dbPath)
    configureSqliteDefaults(this.db, dbPath)
    this.db.exec(CONTEXT_INDEX_SCHEMA_SQL)
    this.db.exec(CONNECTOR_GRANT_SCHEMA_SQL)
    hardenSqliteDatabaseFiles(dbPath)
    this.governance = new ContextIndexGovernanceStore(this.db)
    this.grants = new ConnectorGrantStore(this.db)
    this.externalClients = new ExternalClientStore(this.db)
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Ignore rollback error if transaction was already aborted.
      }
      throw error
    }
  }

  upsertItems(items: readonly ContextItem[]): number {
    if (items.length === 0) {
      return 0
    }
    const upsertItemStmt = this.db.prepare(`
      INSERT INTO context_items (
        id, connector_id, account_id, kind, title, snippet, body,
        authors_json, participants_json, timestamp, source_url, thread_id,
        metadata_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        connector_id = excluded.connector_id,
        account_id = excluded.account_id,
        kind = excluded.kind,
        title = excluded.title,
        snippet = excluded.snippet,
        body = excluded.body,
        authors_json = excluded.authors_json,
        participants_json = excluded.participants_json,
        timestamp = excluded.timestamp,
        source_url = excluded.source_url,
        thread_id = excluded.thread_id,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at
    `)
    const deleteFtsStmt = this.db.prepare('DELETE FROM context_items_fts WHERE item_id = ?')
    const insertFtsStmt = this.db.prepare(`
      INSERT INTO context_items_fts (item_id, title, snippet, body, authors, participants)
      VALUES (?, ?, ?, ?, ?, ?)
    `)

    this.runInTransaction(() => {
      for (const item of items) {
        upsertItemStmt.run(
          item.id,
          String(item.connectorId),
          item.accountId,
          item.kind,
          item.title,
          item.snippet,
          item.body,
          JSON.stringify(item.authors),
          JSON.stringify(item.participants),
          item.timestamp,
          item.sourceUrl ?? null,
          item.threadId ?? null,
          JSON.stringify(item.metadata),
          item.updatedAt
        )
        deleteFtsStmt.run(item.id)
        insertFtsStmt.run(
          item.id,
          item.title,
          item.snippet,
          item.body,
          item.authors.join(' '),
          item.participants.join(' ')
        )
      }
    })
    return items.length
  }

  getItem(id: string): ContextItem | null {
    const raw = this.db.prepare('SELECT * FROM context_items WHERE id = ?').get(id)
    const parsed = ContextItemRowSchema.safeParse(raw)
    return parsed.success ? mapItemRow(parsed.data) : null
  }

  countItems(connectorId: ContextConnectorId, accountId?: string): number {
    const sql = accountId
      ? 'SELECT COUNT(*) AS count FROM context_items WHERE connector_id = ? AND account_id = ?'
      : 'SELECT COUNT(*) AS count FROM context_items WHERE connector_id = ?'
    const row = accountId
      ? this.db.prepare(sql).get(String(connectorId), accountId)
      : this.db.prepare(sql).get(String(connectorId))
    return row && typeof row === 'object' && 'count' in row && typeof row.count === 'number'
      ? row.count
      : 0
  }

  search(query: ContextQuery): ContextSearchHit[] {
    const limit = Math.min(Math.max(query.limit ?? DEFAULT_SEARCH_LIMIT, 1), MAX_SEARCH_LIMIT)
    const ftsQuery = buildFtsMatchQuery(query.query)
    const { conditions, params } = buildSearchFilters({
      connectorIds: query.connectorIds?.map(String),
      accountId: query.accountId,
      kind: query.kind,
      after: query.after,
      before: query.before
    })

    const rawRows =
      ftsQuery !== null
        ? this.db
            .prepare(
              `SELECT ci.*, bm25(context_items_fts) AS rank
               FROM context_items_fts
               JOIN context_items ci ON ci.id = context_items_fts.item_id
               ${conditions.length > 0 ? `WHERE context_items_fts MATCH ? AND ${conditions.join(' AND ')}` : 'WHERE context_items_fts MATCH ?'}
               ORDER BY rank ASC, ci.timestamp DESC
               LIMIT ?`
            )
            .all(ftsQuery, ...params, limit)
        : this.db
            .prepare(
              `SELECT ci.*
               FROM context_items ci
               ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
               ORDER BY ci.timestamp DESC
               LIMIT ?`
            )
            .all(...params, limit)

    const hits: ContextSearchHit[] = []
    for (const raw of rawRows) {
      const parsed = ContextItemRowSchema.safeParse(raw)
      if (parsed.success) {
        hits.push({
          item: mapItemRow(parsed.data),
          score: typeof parsed.data.rank === 'number' ? -parsed.data.rank : 0
        })
      }
    }
    return hits
  }

  getCursor(connectorId: ContextConnectorId, accountId: string): ContextSyncCursorRecord | null {
    const raw = this.db
      .prepare('SELECT * FROM context_sync_cursors WHERE connector_id = ? AND account_id = ?')
      .get(String(connectorId), accountId)
    const parsed = SyncCursorRowSchema.safeParse(raw)
    return parsed.success
      ? {
          connectorId: parsed.data.connector_id,
          accountId: parsed.data.account_id,
          cursor: parsed.data.cursor,
          lastSyncedAt: parsed.data.last_synced_at,
          lastError: parsed.data.last_error
        }
      : null
  }

  setCursor(record: ContextSyncCursorRecord): void {
    this.db
      .prepare(
        `INSERT INTO context_sync_cursors (connector_id, account_id, cursor, last_synced_at, last_error)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(connector_id, account_id) DO UPDATE SET
           cursor = excluded.cursor,
           last_synced_at = excluded.last_synced_at,
           last_error = excluded.last_error`
      )
      .run(
        String(record.connectorId),
        record.accountId,
        record.cursor,
        record.lastSyncedAt,
        record.lastError
      )
  }

  deleteByConnector(connectorId: ContextConnectorId): number {
    return this.deleteItemsWhere('connector_id = ?', [String(connectorId)])
  }

  deleteByAccount(connectorId: ContextConnectorId, accountId: string): number {
    // Emails and logins: the caller's spelling may differ from the one indexed.
    return this.deleteItemsWhere('connector_id = ? AND account_id = ? COLLATE NOCASE', [
      String(connectorId),
      accountId
    ])
  }

  private deleteItemsWhere(whereClause: string, params: readonly string[]): number {
    let removed = 0
    this.runInTransaction(() => {
      this.db
        .prepare(
          `DELETE FROM context_items_fts WHERE item_id IN (SELECT id FROM context_items WHERE ${whereClause})`
        )
        .run(...params)
      const result = this.db
        .prepare(`DELETE FROM context_items WHERE ${whereClause}`)
        .run(...params)
      removed = Number(result.changes)
      this.db.prepare(`DELETE FROM context_sync_cursors WHERE ${whereClause}`).run(...params)
    })
    return removed
  }

  getBotPermission = (botId: string, connectorId: ContextConnectorId): BotConnectorPermissionMode =>
    this.grants.find(botId, connectorId)?.mode ?? 'off'

  getBotPermissions = (botId: string): BotConnectorPermissionRecord[] =>
    this.grants.list(botId).map(toPermissionRecord)

  setBotPermission = (
    botId: string,
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode,
    updatedAt?: number,
    options?: { allowedRepos?: readonly string[] }
  ): BotConnectorPermissionRecord =>
    toPermissionRecord(this.grants.setOwnerMode(botId, connectorId, mode, options, updatedAt))

  recordAudit = (record: ContextAuditRecord): void => this.governance.recordAudit(record)
  listAuditLogs = (botId?: string, limit?: number): ContextAuditRecord[] =>
    this.governance.listAuditLogs(botId, limit)
  saveApprovalRequest = (request: WriteApprovalRequest): void =>
    this.governance.saveApprovalRequest(request)
  getApprovalRequest = (id: string): WriteApprovalRequest | null =>
    this.governance.getApprovalRequest(id)
  findPendingApproval = (
    principalKey: string,
    digest: string,
    now: number = Date.now()
  ): WriteApprovalRequest | null => this.governance.findPendingApproval(principalKey, digest, now)
  listApprovalRequests = (botId?: string, status?: WriteApprovalStatus): WriteApprovalRequest[] =>
    this.governance.listApprovalRequests(botId, status)
  resolveApprovalRequest = (
    id: string,
    status: Exclude<WriteApprovalStatus, 'pending'>,
    resolvedAt?: number,
    details?: ApprovalResolutionDetails
  ): boolean => this.governance.resolveApprovalRequest(id, status, resolvedAt, details)
  transitionApprovalStatus = (
    id: string,
    fromStatus: WriteApprovalStatus,
    toStatus: WriteApprovalStatus,
    resolvedAt?: number
  ): boolean => this.governance.transitionApprovalStatus(id, fromStatus, toStatus, resolvedAt)

  close(): void {
    this.db.close()
  }
}
