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
import { HubEntryProofSchema, type HubEntryProof } from './hub-config-entry'

/** An agent outside Knotport that reaches this host's accounts through `knotport mcp`. */
export type ExternalClient = {
  id: string
  /** The agent whose config holds the entry, or `custom` for one set up by hand. */
  agent: string
  label: string
  transport: ExternalClientTransport
  configPath: string | null
  /** Null once the entry is out of that file. */
  entryName: string | null
  entryProof: HubEntryProof | null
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
    entry_proof_json: z.string().nullable(),
    token_hash: z.string(),
    yields_json: z.string().nullable(),
    created_at: z.number(),
    last_seen_at: z.number().nullable(),
    revoked_at: z.number().nullable()
  })
)

function parsed<T>(schema: z.ZodType<T>, raw: string | null): T | null {
  try {
    return raw === null ? null : schema.parse(JSON.parse(raw))
  } catch {
    return null
  }
}

function toClient(raw: unknown): ExternalClient | null {
  const read = ClientRowSchema.safeParse(raw)
  if (!read.success) {
    return null
  }
  const row = read.data
  return {
    id: row.id,
    agent: row.agent,
    label: row.label,
    transport: row.transport,
    configPath: row.config_path,
    entryName: row.entry_name,
    entryProof: parsed(HubEntryProofSchema, row.entry_proof_json),
    yields: parsed(HubYieldsSchema, row.yields_json) ?? {},
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at
  }
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')

export function mintHubToken(clientId: string): string {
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
    const token = mintHubToken(id)
    const client: ExternalClient = {
      id,
      agent: input.agent,
      label: input.label,
      transport: input.transport,
      configPath: input.configPath ?? null,
      entryName: input.entryName ?? null,
      entryProof: null,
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

  /** Makes `token` the client's only one, whether or not the client was removed before. */
  setToken(id: string, token: string): void {
    this.db
      .prepare(
        'UPDATE connector_external_clients SET token_hash = ?, revoked_at = NULL WHERE id = ?'
      )
      .run(hashOf(token), id)
  }

  /** Remembers the client as it is; the answer puts it back. */
  snapshot(id: string): () => void {
    const row = ClientRowSchema.parse(
      this.db.prepare('SELECT * FROM connector_external_clients WHERE id = ?').get(id)
    )
    return () => {
      this.db
        .prepare(
          `UPDATE connector_external_clients
           SET label = ?, transport = ?, config_path = ?, entry_name = ?, entry_proof_json = ?,
               token_hash = ?, yields_json = ?, revoked_at = ? WHERE id = ?`
        )
        .run(
          row.label,
          row.transport,
          row.config_path,
          row.entry_name,
          row.entry_proof_json,
          row.token_hash,
          row.yields_json,
          row.revoked_at,
          id
        )
    }
  }

  /** Where the client's entry stands; null once it is out of the file. */
  setEntry(
    id: string,
    entry: {
      configPath: string
      entryName: string
      transport: ExternalClientTransport
      proof: HubEntryProof
    } | null
  ): void {
    if (entry === null) {
      this.db
        .prepare(
          'UPDATE connector_external_clients SET entry_name = NULL, entry_proof_json = NULL WHERE id = ?'
        )
        .run(id)
      return
    }
    this.db
      .prepare(
        `UPDATE connector_external_clients
         SET config_path = ?, entry_name = ?, transport = ?, entry_proof_json = ? WHERE id = ?`
      )
      .run(entry.configPath, entry.entryName, entry.transport, JSON.stringify(entry.proof), id)
  }

  setLabel(id: string, label: string): void {
    this.db.prepare('UPDATE connector_external_clients SET label = ? WHERE id = ?').run(label, id)
  }

  /** Removed clients, newest first: one can still have its entry or its grants. */
  listRevoked(): ExternalClient[] {
    return this.db
      .prepare(
        'SELECT * FROM connector_external_clients WHERE revoked_at IS NOT NULL ORDER BY revoked_at DESC, rowid DESC'
      )
      .all()
      .flatMap((row) => toClient(row) ?? [])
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
