import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import {
  HUB_CLIENT_TOKEN_PREFIX,
  HUB_LAST_SEEN_WRITE_INTERVAL_MS
} from '../../shared/mcp-hub/hub-defaults'
import {
  EXTERNAL_CLIENT_TRANSPORTS,
  HubYieldsSchema,
  type ExternalClientTransport,
  type HubYields
} from '../../shared/mcp-hub/hub-clients'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type SyncDatabase from '../sqlite/sync-database'

/** An agent outside Knotport that reaches this host's accounts through `knotport mcp`. */
export type ExternalClient = {
  id: string
  /** The agent whose config holds the entry, or `custom` for one set up by hand. */
  agent: string
  label: string
  transport: ExternalClientTransport
  configPath: string | null
  entryName: string | null
  yields: HubYields
  createdAt: number
  lastSeenAt: number | null
  revokedAt: number | null
}

const ClientRowSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    agent: z.string(),
    label: z.string(),
    transport: z.enum(EXTERNAL_CLIENT_TRANSPORTS),
    config_path: z.string().nullable(),
    entry_name: z.string().nullable(),
    token_hash: z.string(),
    yields_json: z.string().nullable(),
    created_at: z.number(),
    last_seen_at: z.number().nullable(),
    revoked_at: z.number().nullable()
  })
)

function parseYields(raw: string | null): HubYields {
  try {
    return HubYieldsSchema.parse(JSON.parse(raw ?? '{}'))
  } catch {
    return {}
  }
}

function toClient(raw: unknown): ExternalClient | null {
  const parsed = ClientRowSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }
  const row = parsed.data
  return {
    id: row.id,
    agent: row.agent,
    label: row.label,
    transport: row.transport,
    configPath: row.config_path,
    entryName: row.entry_name,
    yields: parseYields(row.yields_json),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at
  }
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

function mintToken(clientId: string): string {
  return `${HUB_CLIENT_TOKEN_PREFIX}${clientId}.${randomBytes(32).toString('base64url')}`
}

/** The client a token names, before anything proves it. */
function clientIdOf(token: string): string | null {
  const [clientId, secret, ...rest] = token.startsWith(HUB_CLIENT_TOKEN_PREFIX)
    ? token.slice(HUB_CLIENT_TOKEN_PREFIX.length).split('.')
    : []
  return clientId && secret && rest.length === 0 ? clientId : null
}

export type NewExternalClient = Pick<ExternalClient, 'agent' | 'label' | 'transport'> &
  Partial<Pick<ExternalClient, 'configPath' | 'entryName' | 'yields'>>

/** The agents attached to this host. Only a token's hash is kept: the token itself lives in the
 *  agent's own config and opens nothing but this computer's hub. */
export class ExternalClientStore {
  constructor(private readonly db: SyncDatabase) {}

  create(input: NewExternalClient, now = Date.now()): { client: ExternalClient; token: string } {
    const id = `ext_${randomBytes(9).toString('base64url')}`
    const token = mintToken(id)
    const client: ExternalClient = {
      id,
      agent: input.agent,
      label: input.label,
      transport: input.transport,
      configPath: input.configPath ?? null,
      entryName: input.entryName ?? null,
      yields: input.yields ?? {},
      createdAt: now,
      lastSeenAt: null,
      revokedAt: null
    }
    this.db
      .prepare(
        `INSERT INTO connector_external_clients
           (id, agent, label, transport, config_path, entry_name, token_hash, yields_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        client.agent,
        client.label,
        client.transport,
        client.configPath,
        client.entryName,
        hashOf(token),
        JSON.stringify(client.yields),
        now
      )
    return { client, token }
  }

  get(id: string): ExternalClient | null {
    return toClient(
      this.db.prepare('SELECT * FROM connector_external_clients WHERE id = ?').get(id)
    )
  }

  /** The clients still attached, oldest first. */
  list(): ExternalClient[] {
    return this.db
      .prepare(
        'SELECT * FROM connector_external_clients WHERE revoked_at IS NULL ORDER BY created_at ASC, rowid ASC'
      )
      .all()
      .flatMap((row) => toClient(row) ?? [])
  }

  /** The attached client this token belongs to; null for an unknown and a removed one alike. */
  authenticate(token: string): ExternalClient | null {
    const id = clientIdOf(token)
    const row =
      id === null
        ? undefined
        : this.db.prepare('SELECT * FROM connector_external_clients WHERE id = ?').get(id)
    const parsed = ClientRowSchema.safeParse(row)
    if (!parsed.success || parsed.data.revoked_at !== null) {
      return null
    }
    const stored = Buffer.from(parsed.data.token_hash, 'hex')
    const given = Buffer.from(hashOf(token), 'hex')
    return stored.length === given.length && timingSafeEqual(stored, given) ? toClient(row) : null
  }

  /** Replaces the client's token; the one before it stops working now. */
  rotateToken(id: string): string {
    const token = mintToken(id)
    this.db
      .prepare('UPDATE connector_external_clients SET token_hash = ? WHERE id = ?')
      .run(hashOf(token), id)
    return token
  }

  setEntry(id: string, entry: { configPath: string; entryName: string }): void {
    this.db
      .prepare('UPDATE connector_external_clients SET config_path = ?, entry_name = ? WHERE id = ?')
      .run(entry.configPath, entry.entryName, id)
  }

  setYields(id: string, yields: HubYields): void {
    this.db
      .prepare('UPDATE connector_external_clients SET yields_json = ? WHERE id = ?')
      .run(JSON.stringify(yields), id)
  }

  /** Written at most once per interval, since an agent may call many tools a second. */
  seen(client: ExternalClient, now = Date.now()): void {
    if (now - (client.lastSeenAt ?? 0) >= HUB_LAST_SEEN_WRITE_INTERVAL_MS) {
      this.db
        .prepare('UPDATE connector_external_clients SET last_seen_at = ? WHERE id = ?')
        .run(now, client.id)
    }
  }

  revoke(id: string, now = Date.now()): void {
    this.db
      .prepare(
        'UPDATE connector_external_clients SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL'
      )
      .run(now, id)
  }

  /** Undoes `create` for a client whose entry was never written. */
  forget(id: string): void {
    this.db.prepare('DELETE FROM connector_external_clients WHERE id = ?').run(id)
  }
}
