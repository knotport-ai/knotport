// Personal-node local resource binding store (`local_resource_bindings`).
// Maps opaque cloud `resource_id` -> local SQLite/artifact path strictly inside `~/.knotport/`.
// Local paths stored here are NEVER uploaded to `knotport-server`.
import {
  NetworkResourceWire,
  type AccessActorKind,
  type AccessEventKind,
  type NetworkResource,
  type ResourceAnalytics,
  type ResourceKind,
  type ResourceOwnerKind
} from '../../shared/ucp/ucp-wire'
import SyncDatabase from '../sqlite/sync-database'
import {
  countLocalResourceViews,
  queryLocalResourceAnalytics,
  recordLocalResourceAccessEvent
} from './local-resource-analytics'

export type LocalResourceBinding = {
  resourceId: string
  ownerScope: ResourceOwnerKind
  localKind: ResourceKind
  localPathOrDsn: string
  schemaAdapter: string
  assignedBotId: string | null
  readOnlyCacheEnabled: boolean
  updatedAt: string
}

const LOCAL_BINDINGS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS local_resource_bindings (
  resource_id             TEXT PRIMARY KEY,
  owner_scope             TEXT NOT NULL CHECK (owner_scope IN ('account', 'group')),
  local_kind              TEXT NOT NULL CHECK (local_kind IN ('website', 'database', 'service', 'bot_capability', 'document_collection')),
  local_path_or_dsn       TEXT NOT NULL,
  schema_adapter          TEXT NOT NULL DEFAULT 'canonical_store_sqlite',
  assigned_bot_id         TEXT,
  read_only_cache_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at              TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS local_lan_resources (
  resource_id             TEXT PRIMARY KEY,
  resource_slug           TEXT NOT NULL,
  payload_json            TEXT NOT NULL,
  updated_at              TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS local_resource_access_events (
  event_id                TEXT PRIMARY KEY,
  resource_id             TEXT NOT NULL,
  event_kind              TEXT NOT NULL CHECK (event_kind IN ('view', 'discover', 'domain_hit', 'invoke')),
  actor_kind              TEXT NOT NULL CHECK (actor_kind IN ('human', 'bot', 'anonymous')),
  visitor_hash            TEXT NOT NULL,
  referrer_domain         TEXT,
  created_at              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_resource_access_events_res_time
  ON local_resource_access_events (resource_id, created_at DESC);
`

type LocalBindingRow = {
  resource_id: string
  owner_scope: ResourceOwnerKind
  local_kind: ResourceKind
  local_path_or_dsn: string
  schema_adapter: string
  assigned_bot_id: string | null
  read_only_cache_enabled: number
  updated_at: string
}

function toBinding(row: LocalBindingRow): LocalResourceBinding {
  return {
    resourceId: row.resource_id,
    ownerScope: row.owner_scope,
    localKind: row.local_kind,
    localPathOrDsn: row.local_path_or_dsn,
    schemaAdapter: row.schema_adapter,
    assignedBotId: row.assigned_bot_id,
    readOnlyCacheEnabled: row.read_only_cache_enabled === 1,
    updatedAt: row.updated_at
  }
}

export class LocalResourceBindingsStore {
  private readonly db: SyncDatabase
  private readonly ownsDb: boolean

  constructor(source: string | SyncDatabase) {
    if (typeof source === 'string') {
      this.db = new SyncDatabase(source, { timeout: 5000 })
      this.ownsDb = true
      if (source !== ':memory:') {
        this.db.pragma('journal_mode = WAL')
      }
    } else {
      this.db = source
      this.ownsDb = false
    }
    this.db.exec(LOCAL_BINDINGS_SCHEMA_SQL)
  }

  close(): void {
    if (this.ownsDb) {
      this.db.close()
    }
  }

  upsert(
    binding: Omit<LocalResourceBinding, 'updatedAt'>,
    now: Date = new Date()
  ): LocalResourceBinding {
    const updatedAt = now.toISOString()
    this.db
      .prepare(
        `INSERT INTO local_resource_bindings (
          resource_id, owner_scope, local_kind, local_path_or_dsn, schema_adapter,
          assigned_bot_id, read_only_cache_enabled, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(resource_id) DO UPDATE SET
          owner_scope = excluded.owner_scope,
          local_kind = excluded.local_kind,
          local_path_or_dsn = excluded.local_path_or_dsn,
          schema_adapter = excluded.schema_adapter,
          assigned_bot_id = excluded.assigned_bot_id,
          read_only_cache_enabled = excluded.read_only_cache_enabled,
          updated_at = excluded.updated_at`
      )
      .run(
        binding.resourceId,
        binding.ownerScope,
        binding.localKind,
        binding.localPathOrDsn,
        binding.schemaAdapter,
        binding.assignedBotId,
        binding.readOnlyCacheEnabled ? 1 : 0,
        updatedAt
      )
    return { ...binding, updatedAt }
  }

  get(resourceId: string): LocalResourceBinding | null {
    const row = this.db
      .prepare(
        `SELECT resource_id, owner_scope, local_kind, local_path_or_dsn, schema_adapter,
                assigned_bot_id, read_only_cache_enabled, updated_at
         FROM local_resource_bindings
         WHERE resource_id = ?`
      )
      .get(resourceId) as LocalBindingRow | undefined
    return row ? toBinding(row) : null
  }

  list(): LocalResourceBinding[] {
    const rows = this.db
      .prepare(
        `SELECT resource_id, owner_scope, local_kind, local_path_or_dsn, schema_adapter,
                assigned_bot_id, read_only_cache_enabled, updated_at
         FROM local_resource_bindings
         ORDER BY updated_at DESC`
      )
      .all() as LocalBindingRow[]
    return rows.map(toBinding)
  }

  remove(resourceId: string): boolean {
    const info = this.db
      .prepare(`DELETE FROM local_resource_bindings WHERE resource_id = ?`)
      .run(resourceId)
    return Number(info.changes) > 0
  }

  upsertLanResource(resource: NetworkResource, now: Date = new Date()): NetworkResource {
    const updatedAt = resource.updated_at ?? now.toISOString()
    const normalized: NetworkResource = { ...resource, updated_at: updatedAt }
    this.db
      .prepare(
        `INSERT INTO local_lan_resources (resource_id, resource_slug, payload_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(resource_id) DO UPDATE SET
           resource_slug = excluded.resource_slug,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .run(normalized.resource_id, normalized.resource_slug, JSON.stringify(normalized), updatedAt)
    return normalized
  }

  getLanResource(resourceId: string): NetworkResource | null {
    const row = this.db
      .prepare(`SELECT payload_json FROM local_lan_resources WHERE resource_id = ?`)
      .get(resourceId) as { payload_json: string } | undefined
    if (!row) {
      return null
    }
    return parseLanResource(row.payload_json)
  }

  listLanResources(): NetworkResource[] {
    const rows = this.db
      .prepare(`SELECT payload_json FROM local_lan_resources ORDER BY updated_at DESC`)
      .all() as { payload_json: string }[]
    const resources: NetworkResource[] = []
    for (const row of rows) {
      const parsed = parseLanResource(row.payload_json)
      if (parsed && parsed.status !== 'archived') {
        resources.push(parsed)
      }
    }
    return resources
  }

  removeLanResource(resourceId: string): boolean {
    this.db
      .prepare(`DELETE FROM local_resource_access_events WHERE resource_id = ?`)
      .run(resourceId)
    const info = this.db
      .prepare(`DELETE FROM local_lan_resources WHERE resource_id = ?`)
      .run(resourceId)
    return Number(info.changes) > 0
  }

  recordLocalAccessEvent(input: {
    resourceId: string
    eventKind: AccessEventKind
    actorKind?: AccessActorKind
    visitorHash?: string
    referrerDomain?: string | null
    now?: Date
  }): void {
    recordLocalResourceAccessEvent(this.db, input)
  }

  countLocalViews(resourceId: string): number {
    return countLocalResourceViews(this.db, resourceId)
  }

  getLocalResourceAnalytics(
    resourceId: string,
    days: 7 | 14 | 30 = 7,
    now: Date = new Date()
  ): ResourceAnalytics {
    return queryLocalResourceAnalytics(this.db, resourceId, days, now)
  }
}

function parseLanResource(rawJson: string): NetworkResource | null {
  try {
    const parsed = NetworkResourceWire.safeParse(JSON.parse(rawJson))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
