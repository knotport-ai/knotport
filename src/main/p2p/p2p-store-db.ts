import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { RatchetState } from '../../shared/p2p/p2p-ratchet'
import type { P2pActiveTransport, P2pEncryptedEnvelope } from '../../shared/p2p/p2p-wire'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import { configureSqliteDefaults, ensureSqliteParentDir } from '../sqlite/incremental-auto-vacuum'
import SyncDatabase from '../sqlite/sync-database'
import { createP2pSecretSealer, type P2pSecretSealer } from './p2p-secret-seal'
import {
  ensurePrivateMessageMetadataColumns,
  P2P_SQL,
  P2P_STORE_DDL,
  P2P_STORE_SCHEMA_VERSION
} from './p2p-store-ddl'
import {
  isRowRecord,
  mapPeerIdentityRow,
  mapPrivateBotPermissionRow,
  mapPrivateMessageRow,
  mapPrivateOutboxRow,
  parseLocalSecretsJson,
  parseRatchetStateJson,
  parseStringArrayJson,
  type LocalP2pIdentityRecord,
  type PinnedPeerIdentityRecord,
  type PrivateBotPermissionRecord,
  type PrivateMessageRecord,
  type PrivateOutboxRecord
} from './p2p-store-types'

export type {
  LocalP2pIdentityRecord,
  LocalP2pIdentitySecrets,
  PinnedPeerIdentityRecord,
  PrivateBotPermissionRecord,
  PrivateMessageRecord,
  PrivateOutboxRecord,
  StoredOneTimePreKey
} from './p2p-store-types'

export class P2pStoreDb {
  private readonly db: SyncDatabase
  private readonly sealer: P2pSecretSealer

  constructor(options?: { dbPath?: string; sealer?: P2pSecretSealer }) {
    const dbPath = options?.dbPath ?? ':memory:'
    ensureSqliteParentDir(dbPath)
    this.db = new SyncDatabase(dbPath, { timeout: 5_000 })
    this.sealer = options?.sealer ?? createP2pSecretSealer()
    configureSqliteDefaults(this.db, dbPath)
    this.db.exec(P2P_STORE_DDL)
    ensurePrivateMessageMetadataColumns(this.db)
    this.db.pragma(`user_version = ${P2P_STORE_SCHEMA_VERSION}`)
    hardenSqliteDatabaseFiles(dbPath)
  }

  close(): void {
    this.db.close()
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Ignore rollback failure when transaction is already aborted.
      }
      throw error
    }
  }

  getLocalIdentity(): LocalP2pIdentityRecord | null {
    const row: unknown = this.db.prepare(P2P_SQL.selectLocalIdentity).get()
    if (!isRowRecord(row)) {
      return null
    }
    return {
      endpointId: parseP2pEndpointId(String(row.endpoint_id)).canonical,
      identityEd25519Pub: String(row.identity_ed25519_pub),
      identityX25519Pub: String(row.identity_x25519_pub),
      signedPreKeyId: Number(row.signed_prekey_id),
      signedPreKeyPub: String(row.signed_prekey_pub),
      signedPreKeySig: String(row.signed_prekey_sig),
      secrets: parseLocalSecretsJson(this.sealer.unseal(String(row.secrets_sealed))),
      relayHints: parseStringArrayJson(String(row.relay_hints_json)),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    }
  }

  saveLocalIdentity(record: LocalP2pIdentityRecord): void {
    this.db
      .prepare(P2P_SQL.upsertLocalIdentity)
      .run(
        record.endpointId,
        record.identityEd25519Pub,
        record.identityX25519Pub,
        record.signedPreKeyId,
        record.signedPreKeyPub,
        record.signedPreKeySig,
        this.sealer.seal(JSON.stringify(record.secrets)),
        JSON.stringify(record.relayHints),
        record.createdAt,
        record.updatedAt
      )
  }

  getPeerIdentity(peerEndpointId: P2pEndpointId): PinnedPeerIdentityRecord | null {
    const row: unknown = this.db.prepare(P2P_SQL.selectPeerIdentity).get(peerEndpointId)
    return isRowRecord(row) ? mapPeerIdentityRow(row) : null
  }

  upsertPeerIdentity(record: PinnedPeerIdentityRecord): void {
    this.db
      .prepare(P2P_SQL.upsertPeerIdentity)
      .run(
        record.peerEndpointId,
        record.identityEd25519Pub,
        record.identityX25519Pub,
        record.fingerprint,
        record.trustState,
        record.observedNewEd25519Pub,
        JSON.stringify(record.relayHints),
        record.verifiedAt,
        record.updatedAt
      )
  }

  getRatchetSession(peerEndpointId: P2pEndpointId): RatchetState | null {
    const row: unknown = this.db
      .prepare(`SELECT state_sealed FROM p2p_ratchet_sessions WHERE peer_endpoint_id = ?`)
      .get(peerEndpointId)
    return isRowRecord(row)
      ? parseRatchetStateJson(this.sealer.unseal(String(row.state_sealed)))
      : null
  }

  deleteRatchetSession(peerEndpointId: P2pEndpointId): void {
    this.db
      .prepare(`DELETE FROM p2p_ratchet_sessions WHERE peer_endpoint_id = ?`)
      .run(peerEndpointId)
  }

  /** Atomically commits ratchet state, outbox frame, and optional chat message before wire write. */
  commitOutgoingEnvelope(params: {
    peerEndpointId: P2pEndpointId
    nextRatchetState: RatchetState
    envelope: P2pEncryptedEnvelope
    message?: PrivateMessageRecord
    nowIso: string
  }): void {
    const sealed = this.sealer.seal(JSON.stringify(params.nextRatchetState))
    this.runInTransaction(() => {
      this.db
        .prepare(P2P_SQL.upsertRatchet)
        .run(
          params.peerEndpointId,
          sealed,
          params.nextRatchetState.generation,
          params.nextRatchetState.sendCount,
          params.nextRatchetState.recvCount,
          params.nowIso
        )
      this.db
        .prepare(P2P_SQL.insertOutbox)
        .run(
          params.envelope.envelopeId,
          params.peerEndpointId,
          params.message?.messageId ?? null,
          JSON.stringify(params.envelope),
          params.nowIso,
          params.nowIso
        )
      if (params.message) {
        this.insertMessageRow(params.message)
      }
    })
  }

  /** Atomically records dedup envelope ID, updated ratchet state, and optional decrypted message. */
  commitIncomingEnvelope(params: {
    peerEndpointId: P2pEndpointId
    envelopeId: string
    nextRatchetState: RatchetState
    message?: PrivateMessageRecord
    nowIso: string
  }): boolean {
    const sealed = this.sealer.seal(JSON.stringify(params.nextRatchetState))
    return this.runInTransaction(() => {
      const existing = this.db
        .prepare(`SELECT 1 FROM p2p_received_envelopes WHERE envelope_id = ?`)
        .get(params.envelopeId)
      if (existing) {
        return false
      }
      this.db
        .prepare(
          `INSERT INTO p2p_received_envelopes (envelope_id, peer_endpoint_id, received_at) VALUES (?, ?, ?)`
        )
        .run(params.envelopeId, params.peerEndpointId, params.nowIso)
      this.db
        .prepare(P2P_SQL.upsertRatchet)
        .run(
          params.peerEndpointId,
          sealed,
          params.nextRatchetState.generation,
          params.nextRatchetState.sendCount,
          params.nextRatchetState.recvCount,
          params.nowIso
        )
      if (params.message) {
        this.insertMessageRow(params.message)
      }
      return true
    })
  }

  markOutboxDelivered(
    envelopeId: string,
    transport: P2pActiveTransport,
    messageId?: string | null
  ): void {
    this.runInTransaction(() => {
      this.db.prepare(`DELETE FROM p2p_private_outbox WHERE envelope_id = ?`).run(envelopeId)
      if (messageId) {
        this.db
          .prepare(
            `UPDATE p2p_private_messages SET delivery_state = 'sent', transport = ? WHERE message_id = ?`
          )
          .run(transport, messageId)
      }
    })
  }

  recordOutboxAttemptFailure(envelopeId: string, errorMessage: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE p2p_private_outbox SET attempts = attempts + 1, last_error = ?, updated_at = ?
         WHERE envelope_id = ?`
      )
      .run(errorMessage, nowIso, envelopeId)
  }

  listOutboxForPeer(peerEndpointId: P2pEndpointId): PrivateOutboxRecord[] {
    const rows: unknown[] = this.db.prepare(P2P_SQL.selectOutboxForPeer).all(peerEndpointId)
    return rows.filter(isRowRecord).map(mapPrivateOutboxRow)
  }

  countPendingOutbox(peerEndpointId?: P2pEndpointId): number {
    const row: unknown = peerEndpointId
      ? this.db
          .prepare(`SELECT COUNT(*) AS cnt FROM p2p_private_outbox WHERE peer_endpoint_id = ?`)
          .get(peerEndpointId)
      : this.db.prepare(`SELECT COUNT(*) AS cnt FROM p2p_private_outbox`).get()
    return isRowRecord(row) ? Number(row.cnt ?? 0) : 0
  }

  listPrivateMessages(peerEndpointId: P2pEndpointId, limit = 100): PrivateMessageRecord[] {
    const rows: unknown[] = this.db
      .prepare(P2P_SQL.selectMessagesForPeer)
      .all(peerEndpointId, limit)
    return rows.filter(isRowRecord).map(mapPrivateMessageRow)
  }

  listPrivateBotPermissions(peerEndpointId: P2pEndpointId): PrivateBotPermissionRecord[] {
    const rows: unknown[] = this.db.prepare(P2P_SQL.selectBotPermissionsForPeer).all(peerEndpointId)
    return rows.filter(isRowRecord).map(mapPrivateBotPermissionRow)
  }

  getPrivateBotPermission(
    peerEndpointId: P2pEndpointId,
    botId: string
  ): PrivateBotPermissionRecord | null {
    const row: unknown = this.db.prepare(P2P_SQL.selectBotPermission).get(peerEndpointId, botId)
    return isRowRecord(row) ? mapPrivateBotPermissionRow(row) : null
  }

  upsertPrivateBotPermission(record: PrivateBotPermissionRecord): void {
    this.db
      .prepare(P2P_SQL.upsertBotPermission)
      .run(
        record.peerEndpointId,
        record.botId,
        record.ownerEndpointId,
        record.botName,
        record.mentionableBy,
        record.avatar ? JSON.stringify(record.avatar) : null,
        record.updatedAt
      )
  }

  private insertMessageRow(message: PrivateMessageRecord): void {
    this.db
      .prepare(P2P_SQL.insertMessage)
      .run(
        message.messageId,
        message.peerEndpointId,
        message.direction,
        message.senderEndpointId,
        message.recipientEndpointId,
        message.body,
        message.replyToMessageId,
        message.threadId ?? null,
        message.senderKind ?? 'person',
        message.mentions?.length ? JSON.stringify(message.mentions) : null,
        message.botMeta ? JSON.stringify(message.botMeta) : null,
        message.envelopeId,
        message.deliveryState,
        message.transport,
        message.createdAt
      )
  }
}
