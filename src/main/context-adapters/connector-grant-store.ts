import { z } from 'zod'
import { normalizeAllowedGitHubRepos } from '../../shared/context-adapters/permission-policy'
import {
  BOT_CONNECTOR_PERMISSION_MODES,
  CONNECTOR_GRANT_ORIGINS,
  CONNECTOR_PRINCIPAL_TYPES,
  type BotConnectorPermissionMode,
  type BotConnectorPermissionRecord,
  type ConnectorGrantOrigin,
  type ConnectorGrantScope,
  type ConnectorPrincipalType,
  type ContextConnectorId
} from '../../shared/context-adapters/types'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type SyncDatabase from '../sqlite/sync-database'
import { parseJsonStringArray } from './context-index-schema'

/** A folder the owner picked on this Mac. Its path never leaves the host's own process. */
export type GrantedFolder = { id: string; name: string; path: string; pin: string }

export type StoredGrantScope = ConnectorGrantScope & {
  /** What turning Google off replaced, so turning it on again restores a Read-only bot as Read-only. */
  resumeMode?: BotConnectorPermissionMode
  folders?: readonly GrantedFolder[]
}

export type ConnectorGrant = {
  /** The bot's id, or `external_client:<id>`, so no two kinds of principal can share a row. */
  principalKey: string
  principalType: ConnectorPrincipalType
  connectorId: ContextConnectorId
  mode: BotConnectorPermissionMode
  allowedRepos?: readonly string[]
  scope: StoredGrantScope
  origin: ConnectorGrantOrigin
  updatedAt: number
}

export type ConnectorGrantWrite = Pick<ConnectorGrant, 'mode'> &
  Partial<Pick<ConnectorGrant, 'allowedRepos' | 'scope' | 'origin' | 'principalType'>>

export function externalClientPrincipalKey(clientId: string): string {
  return `external_client:${clientId}`
}

const ScopeSchema = lazyZodSchema(() =>
  z.object({
    accounts: z.array(z.string()).optional(),
    mcpServers: z.array(z.string()).optional(),
    allRepos: z.literal(true).optional(),
    resumeMode: z.enum(BOT_CONNECTOR_PERMISSION_MODES).optional(),
    folders: z
      .array(z.object({ id: z.string(), name: z.string(), path: z.string(), pin: z.string() }))
      .optional()
  })
)

const GrantRowSchema = lazyZodSchema(() =>
  z.object({
    bot_id: z.string(),
    connector_id: z.string(),
    mode: z.enum(BOT_CONNECTOR_PERMISSION_MODES),
    allowed_repos_json: z.string().nullable(),
    updated_at: z.number(),
    principal_type: z.enum(CONNECTOR_PRINCIPAL_TYPES),
    scope_json: z.string().nullable(),
    origin: z.enum(CONNECTOR_GRANT_ORIGINS)
  })
)

/** Null when a stored scope can't be read: the row must then grant nothing, never everything. */
function parseScope(raw: string | null): StoredGrantScope | null {
  if (raw === null) {
    return {}
  }
  try {
    const parsed = ScopeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function toGrant(raw: unknown): ConnectorGrant | null {
  const parsed = GrantRowSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }
  const row = parsed.data
  const scope = parseScope(row.scope_json)
  return {
    principalKey: row.bot_id,
    principalType: row.principal_type,
    connectorId: row.connector_id,
    mode: scope === null ? 'off' : row.mode,
    ...(row.allowed_repos_json !== null
      ? { allowedRepos: normalizeAllowedGitHubRepos(parseJsonStringArray(row.allowed_repos_json)) }
      : {}),
    scope: scope ?? {},
    origin: row.origin,
    updatedAt: row.updated_at
  }
}

/** The client view of a grant: folder paths and restore state stay on the host. */
export function toPermissionRecord(grant: ConnectorGrant): BotConnectorPermissionRecord {
  const { accounts, mcpServers, allRepos } = grant.scope
  const scope: ConnectorGrantScope = {
    ...(accounts ? { accounts } : {}),
    ...(mcpServers ? { mcpServers } : {}),
    ...(allRepos ? { allRepos } : {})
  }
  return {
    botId: grant.principalKey,
    connectorId: grant.connectorId,
    mode: grant.mode,
    ...(grant.allowedRepos !== undefined ? { allowedRepos: grant.allowedRepos } : {}),
    ...(Object.keys(scope).length > 0 ? { scope } : {}),
    origin: grant.origin,
    updatedAt: grant.updatedAt
  }
}

/**
 * The one table of who may use which connector (`bot_connector_permissions`). Its key stays
 * `(bot_id, connector_id)` with new columns only added, so an older Knotport opening the same file
 * keeps reading and writing it.
 */
export class ConnectorGrantStore {
  constructor(private readonly db: SyncDatabase) {
    this.ensureColumns()
  }

  private ensureColumns(): void {
    const existing = new Set<string>()
    for (const row of this.db.prepare('PRAGMA table_info(bot_connector_permissions)').all()) {
      if (row && typeof row === 'object' && 'name' in row && typeof row.name === 'string') {
        existing.add(row.name)
      }
    }
    const added: readonly (readonly [string, string])[] = [
      ['allowed_repos_json', 'TEXT'],
      ['principal_type', "TEXT NOT NULL DEFAULT 'bot'"],
      ['scope_json', 'TEXT'],
      // Rows from before this column were all written by the owner or with the Superagent.
      ['origin', "TEXT NOT NULL DEFAULT 'explicit'"]
    ]
    for (const [column, type] of added) {
      if (!existing.has(column)) {
        this.db.exec(`ALTER TABLE bot_connector_permissions ADD COLUMN ${column} ${type}`)
      }
    }
  }

  find(principalKey: string, connectorId: ContextConnectorId): ConnectorGrant | null {
    return toGrant(
      this.db
        .prepare('SELECT * FROM bot_connector_permissions WHERE bot_id = ? AND connector_id = ?')
        .get(principalKey, String(connectorId))
    )
  }

  list(principalKey: string): ConnectorGrant[] {
    return this.db
      .prepare('SELECT * FROM bot_connector_permissions WHERE bot_id = ? ORDER BY connector_id ASC')
      .all(principalKey)
      .flatMap((row) => toGrant(row) ?? [])
  }

  /** True for any stored row, one this build can't read included: that one must never be replaced
   *  by a default. */
  has(principalKey: string, connectorId: ContextConnectorId): boolean {
    return (
      this.db
        .prepare(
          'SELECT 1 AS stored FROM bot_connector_permissions WHERE bot_id = ? AND connector_id = ?'
        )
        .get(principalKey, String(connectorId)) !== undefined
    )
  }

  /** Writes the whole row: what `grant` leaves out is cleared. */
  put(
    principalKey: string,
    connectorId: ContextConnectorId,
    grant: ConnectorGrantWrite,
    updatedAt: number = Date.now()
  ): ConnectorGrant {
    const scope = grant.scope ?? {}
    const next: ConnectorGrant = {
      principalKey,
      principalType: grant.principalType ?? 'bot',
      connectorId,
      mode: grant.mode,
      ...(grant.allowedRepos !== undefined
        ? { allowedRepos: normalizeAllowedGitHubRepos(grant.allowedRepos) }
        : {}),
      scope,
      origin: grant.origin ?? 'explicit',
      updatedAt
    }
    this.db
      .prepare(
        `INSERT INTO bot_connector_permissions
           (bot_id, connector_id, mode, allowed_repos_json, updated_at, principal_type, scope_json, origin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(bot_id, connector_id) DO UPDATE SET
           mode = excluded.mode,
           allowed_repos_json = excluded.allowed_repos_json,
           updated_at = excluded.updated_at,
           principal_type = excluded.principal_type,
           scope_json = excluded.scope_json,
           origin = excluded.origin`
      )
      .run(
        principalKey,
        String(connectorId),
        next.mode,
        next.allowedRepos !== undefined ? JSON.stringify(next.allowedRepos) : null,
        updatedAt,
        next.principalType,
        Object.keys(scope).length > 0 ? JSON.stringify(scope) : null,
        next.origin
      )
    return next
  }

  /**
   * The owner's pick of a mode. It keeps the row's accounts and repository allowlist, but a changed
   * mode drops the inherited reach to every repository: only an allowlist gives auto-write then.
   */
  setOwnerMode(
    principalKey: string,
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode,
    options: { allowedRepos?: readonly string[] } = {},
    updatedAt?: number
  ): ConnectorGrant {
    return this.transact(() => {
      const current = this.find(principalKey, connectorId)
      const { resumeMode: _resume, allRepos, ...scope } = current?.scope ?? {}
      const allowedRepos = options.allowedRepos ?? current?.allowedRepos
      const keepsAllRepos = allRepos && current?.mode === mode && allowedRepos === undefined
      return this.put(
        principalKey,
        connectorId,
        {
          mode,
          ...(allowedRepos !== undefined ? { allowedRepos } : {}),
          scope: { ...scope, ...(keepsAllRepos ? { allRepos: true } : {}) },
          origin: 'explicit',
          ...(current ? { principalType: current.principalType } : {})
        },
        updatedAt
      )
    })
  }

  isSeeded(principalKey: string): boolean {
    return (
      this.db
        .prepare('SELECT 1 AS seeded FROM connector_grant_seeds WHERE principal_key = ?')
        .get(principalKey) !== undefined
    )
  }

  markSeeded(principalKey: string, now: number = Date.now()): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO connector_grant_seeds (principal_key, seeded_at) VALUES (?, ?)'
      )
      .run(principalKey, now)
  }

  meta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM connector_grant_meta WHERE key = ?').get(key)
    return row && typeof row === 'object' && 'value' in row && typeof row.value === 'string'
      ? row.value
      : null
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO connector_grant_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(key, value)
  }

  /** Forgets a deleted principal, so its grants can't outlive it. */
  remove(principalKey: string): void {
    this.transact(() => {
      this.db.prepare('DELETE FROM bot_connector_permissions WHERE bot_id = ?').run(principalKey)
      this.db.prepare('DELETE FROM connector_grant_seeds WHERE principal_key = ?').run(principalKey)
    })
  }

  /** One write lock across a read and what it decides: the desktop and knotportd share this file. */
  transact<T>(work: () => T): T {
    if (this.db.isTransaction) {
      return work()
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
