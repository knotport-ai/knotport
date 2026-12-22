import { normalizeAllowedGitHubRepos } from '../../shared/context-adapters/permission-policy'
import type {
  BotConnectorPermissionMode,
  BotConnectorPermissionRecord,
  ConnectorGrantScope,
  ConnectorPrincipalType,
  ContextConnectorId
} from '../../shared/context-adapters/types'
import type SyncDatabase from '../sqlite/sync-database'
import { toGrant, type ConnectorGrant } from './connector-grant-row'

export type { ConnectorGrant, GrantedFolder, StoredGrantScope } from './connector-grant-row'

export type ConnectorGrantWrite = Pick<ConnectorGrant, 'mode'> &
  Partial<Pick<ConnectorGrant, 'allowedRepos' | 'scope' | 'origin' | 'principalType'>>

const EXTERNAL_CLIENT_KEY_PREFIX = 'external_client:'

export function externalClientPrincipalKey(clientId: string): string {
  return `${EXTERNAL_CLIENT_KEY_PREFIX}${clientId}`
}

const sharedConnectionsKey = (principalKey: string): string => `shared_connections:${principalKey}`

/** The external client a principal key names; null for a bot's. */
export function externalClientIdOf(principalKey: string): string | null {
  return principalKey.startsWith(EXTERNAL_CLIENT_KEY_PREFIX)
    ? principalKey.slice(EXTERNAL_CLIENT_KEY_PREFIX.length)
    : null
}

/** The owner's pick can't be stored, said in words that name the fix. */
export class ConnectorGrantRefusal extends Error {}

const GITHUB_AUTO_WRITE_NEEDS_REPOS =
  'Auto write on GitHub needs a repository allowlist. Add the repositories it may change first.'

/** What the owner sets beside a mode; what is left out keeps its value. */
export type OwnerModeOptions = {
  allowedRepos?: readonly string[]
  accounts?: readonly string[]
  mcpServers?: readonly string[]
}

/** The client view of a grant: folder paths and restore state stay on the host. */
export function toPermissionRecord(grant: ConnectorGrant): BotConnectorPermissionRecord {
  const { accounts, mcpServers, mcpServersOff, allRepos, yieldedTo } = grant.scope
  const scope: ConnectorGrantScope = {
    ...(accounts ? { accounts } : {}),
    ...(mcpServers ? { mcpServers } : {}),
    ...(mcpServersOff ? { mcpServersOff } : {}),
    ...(allRepos ? { allRepos } : {}),
    ...(yieldedTo ? { yieldedTo } : {})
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

  /** Every principal's row for one connector: who uses this account. */
  listForConnector(connectorId: ContextConnectorId): ConnectorGrant[] {
    return this.db
      .prepare('SELECT * FROM bot_connector_permissions WHERE connector_id = ? ORDER BY bot_id ASC')
      .all(String(connectorId))
      .flatMap((row) => toGrant(row) ?? [])
  }

  listByPrincipalType(principalType: ConnectorPrincipalType): ConnectorGrant[] {
    return this.db
      .prepare(
        'SELECT * FROM bot_connector_permissions WHERE principal_type = ? ORDER BY bot_id, connector_id'
      )
      .all(principalType)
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
   * mode drops the inherited reach to every repository: only an allowlist gives auto-write then, so
   * Auto write on GitHub without one is refused.
   */
  setOwnerMode(
    principalKey: string,
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode,
    options: OwnerModeOptions = {},
    updatedAt?: number
  ): ConnectorGrant {
    return this.transact(() => {
      const current = this.find(principalKey, connectorId)
      const { resumeMode: _resume, yieldedTo: _yielded, allRepos, ...scope } = current?.scope ?? {}
      const listed = options.allowedRepos ?? current?.allowedRepos
      // An emptied list lifts the limit; a stored empty one would refuse every repository.
      const allowedRepos = listed?.length === 0 ? undefined : listed
      const keepsAllRepos = allRepos && current?.mode === mode && allowedRepos === undefined
      if (
        connectorId === 'github' &&
        mode === 'auto_write' &&
        !keepsAllRepos &&
        normalizeAllowedGitHubRepos(allowedRepos).length === 0
      ) {
        throw new ConnectorGrantRefusal(GITHUB_AUTO_WRITE_NEEDS_REPOS)
      }
      return this.put(
        principalKey,
        connectorId,
        {
          mode,
          ...(allowedRepos !== undefined ? { allowedRepos } : {}),
          scope: {
            ...scope,
            ...(options.accounts ? { accounts: options.accounts } : {}),
            ...(options.mcpServers ? { mcpServers: options.mcpServers } : {}),
            ...(keepsAllRepos ? { allRepos: true } : {})
          },
          origin: 'explicit',
          principalType: externalClientIdOf(principalKey) === null ? 'bot' : 'external_client'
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

  /** Whether this bot was given the connections every bot shares. */
  sharesConnections(principalKey: string): boolean {
    return this.meta(sharedConnectionsKey(principalKey)) !== null
  }

  markSharesConnections(principalKey: string): void {
    this.setMeta(sharedConnectionsKey(principalKey), new Date().toISOString())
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
      this.db
        .prepare('DELETE FROM connector_grant_meta WHERE key = ?')
        .run(sharedConnectionsKey(principalKey))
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
