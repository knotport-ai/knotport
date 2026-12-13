import {
  parseP2pEndpointId,
  type P2pEndpointId,
  type PeerTrustState
} from '../../shared/p2p/p2p-endpoint'
import type { RatchetState } from '../../shared/p2p/p2p-ratchet'
import {
  P2pBotAvatarDescriptorSchema,
  P2pBotMessageMetaSchema,
  P2pEncryptedEnvelopeSchema,
  P2pMessageMentionSchema,
  type P2pActiveTransport,
  type P2pBotAvatarDescriptor,
  type P2pBotMessageMeta,
  type P2pEncryptedEnvelope,
  type P2pMessageMention
} from '../../shared/p2p/p2p-wire'

export type StoredOneTimePreKey = {
  id: string
  publicKeyBase64: string
  privateKeyBase64: string
}

export type LocalP2pIdentitySecrets = {
  identityEd25519PrivBase64: string
  identityX25519PrivBase64: string
  signedPreKeyPrivBase64: string
  oneTimePreKeys: StoredOneTimePreKey[]
}

export type LocalP2pIdentityRecord = {
  endpointId: P2pEndpointId
  identityEd25519Pub: string
  identityX25519Pub: string
  signedPreKeyId: number
  signedPreKeyPub: string
  signedPreKeySig: string
  secrets: LocalP2pIdentitySecrets
  relayHints: string[]
  createdAt: string
  updatedAt: string
}

export type PinnedPeerIdentityRecord = {
  peerEndpointId: P2pEndpointId
  identityEd25519Pub: string
  identityX25519Pub: string
  fingerprint: string
  trustState: Exclude<PeerTrustState, 'UNPINNED'>
  observedNewEd25519Pub: string | null
  relayHints: string[]
  verifiedAt: string | null
  updatedAt: string
}

export type PrivateMessageRecord = {
  messageId: string
  peerEndpointId: P2pEndpointId
  direction: 'outgoing' | 'incoming'
  senderEndpointId: P2pEndpointId
  recipientEndpointId: P2pEndpointId
  body: string
  replyToMessageId: string | null
  threadId?: string | null
  senderKind?: 'person' | 'bot'
  mentions?: P2pMessageMention[]
  botMeta?: P2pBotMessageMeta | null
  envelopeId: string
  deliveryState: 'queued_offline' | 'sent' | 'received'
  transport: P2pActiveTransport
  createdAt: string
}

export type PrivateBotPermissionRecord = {
  peerEndpointId: P2pEndpointId
  botId: string
  ownerEndpointId: P2pEndpointId
  botName: string
  mentionableBy: 'owner' | 'members'
  avatar?: P2pBotAvatarDescriptor | null
  updatedAt: string
}

export type PrivateOutboxRecord = {
  envelopeId: string
  peerEndpointId: P2pEndpointId
  messageId: string | null
  envelope: P2pEncryptedEnvelope
  attempts: number
  lastError: string | null
  createdAt: string
  updatedAt: string
}

export function isRowRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseStringArrayJson(raw: string): string[] {
  const parsed: unknown = JSON.parse(raw)
  return Array.isArray(parsed) ? parsed.map(String) : []
}

export function parseLocalSecretsJson(raw: string): LocalP2pIdentitySecrets {
  const parsed: unknown = JSON.parse(raw)
  if (!isRowRecord(parsed)) {
    throw new Error('Invalid sealed local P2P identity secrets')
  }
  const opksRaw = Array.isArray(parsed.oneTimePreKeys) ? parsed.oneTimePreKeys : []
  const oneTimePreKeys: StoredOneTimePreKey[] = opksRaw.filter(isRowRecord).map((k) => ({
    id: String(k.id),
    publicKeyBase64: String(k.publicKeyBase64),
    privateKeyBase64: String(k.privateKeyBase64)
  }))
  return {
    identityEd25519PrivBase64: String(parsed.identityEd25519PrivBase64),
    identityX25519PrivBase64: String(parsed.identityX25519PrivBase64),
    signedPreKeyPrivBase64: String(parsed.signedPreKeyPrivBase64),
    oneTimePreKeys
  }
}

export function parseRatchetStateJson(raw: string): RatchetState {
  const parsed: unknown = JSON.parse(raw)
  if (!isRowRecord(parsed)) {
    throw new Error('Invalid sealed Double Ratchet state')
  }
  const skippedKeys: Record<string, string> = {}
  if (isRowRecord(parsed.skippedKeys)) {
    for (const [k, v] of Object.entries(parsed.skippedKeys)) {
      skippedKeys[k] = String(v)
    }
  }
  return {
    rootKey: String(parsed.rootKey),
    dhSelfPub: String(parsed.dhSelfPub),
    dhSelfPriv: String(parsed.dhSelfPriv),
    dhRemotePub: typeof parsed.dhRemotePub === 'string' ? parsed.dhRemotePub : null,
    sendChainKey: typeof parsed.sendChainKey === 'string' ? parsed.sendChainKey : null,
    recvChainKey: typeof parsed.recvChainKey === 'string' ? parsed.recvChainKey : null,
    sendCount: Number(parsed.sendCount),
    recvCount: Number(parsed.recvCount),
    prevSendChainLen: Number(parsed.prevSendChainLen),
    skippedKeys,
    generation: Number(parsed.generation)
  }
}

function parseTrustState(raw: string): Exclude<PeerTrustState, 'UNPINNED'> {
  if (raw === 'VERIFIED' || raw === 'KEY_CHANGED') {
    return raw
  }
  return 'TOFU_PINNED'
}

function parseDirection(raw: string): 'outgoing' | 'incoming' {
  return raw === 'incoming' ? 'incoming' : 'outgoing'
}

function parseDeliveryState(raw: string): 'queued_offline' | 'sent' | 'received' {
  if (raw === 'sent' || raw === 'received') {
    return raw
  }
  return 'queued_offline'
}

function parseActiveTransport(raw: string): P2pActiveTransport {
  if (raw === 'direct_lan' || raw === 'direct_wan' || raw === 'stateless_relay') {
    return raw
  }
  return 'offline_queued'
}

export function mapPeerIdentityRow(row: Record<string, unknown>): PinnedPeerIdentityRecord {
  return {
    peerEndpointId: parseP2pEndpointId(String(row.peer_endpoint_id)).canonical,
    identityEd25519Pub: String(row.identity_ed25519_pub),
    identityX25519Pub: String(row.identity_x25519_pub),
    fingerprint: String(row.fingerprint),
    trustState: parseTrustState(String(row.trust_state)),
    observedNewEd25519Pub:
      row.observed_new_ed25519_pub === null ? null : String(row.observed_new_ed25519_pub),
    relayHints: parseStringArrayJson(String(row.relay_hints_json)),
    verifiedAt: row.verified_at === null ? null : String(row.verified_at),
    updatedAt: String(row.updated_at)
  }
}

function parseMentionsJson(raw: unknown): P2pMessageMention[] | undefined {
  if (typeof raw !== 'string' || !raw) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return undefined
    }
    const items: P2pMessageMention[] = []
    for (const entry of parsed) {
      const result = P2pMessageMentionSchema.safeParse(entry)
      if (result.success) {
        items.push(result.data)
      }
    }
    return items.length > 0 ? items : undefined
  } catch {
    return undefined
  }
}

function parseBotMetaJson(raw: unknown): P2pBotMessageMeta | null {
  if (typeof raw !== 'string' || !raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    const result = P2pBotMessageMetaSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

function parseBotAvatarJson(raw: unknown): P2pBotAvatarDescriptor | null {
  if (typeof raw !== 'string' || !raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    const result = P2pBotAvatarDescriptorSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}

export function mapPrivateMessageRow(row: Record<string, unknown>): PrivateMessageRecord {
  const senderKind = row.sender_kind === 'bot' ? 'bot' : 'person'
  const mentions = parseMentionsJson(row.mentions_json)
  const botMeta = parseBotMetaJson(row.bot_meta_json)
  return {
    messageId: String(row.message_id),
    peerEndpointId: parseP2pEndpointId(String(row.peer_endpoint_id)).canonical,
    direction: parseDirection(String(row.direction)),
    senderEndpointId: parseP2pEndpointId(String(row.sender_endpoint_id)).canonical,
    recipientEndpointId: parseP2pEndpointId(String(row.recipient_endpoint_id)).canonical,
    body: String(row.body),
    replyToMessageId: row.reply_to_message_id === null ? null : String(row.reply_to_message_id),
    ...(row.thread_id !== null && row.thread_id !== undefined
      ? { threadId: String(row.thread_id) }
      : {}),
    senderKind,
    ...(mentions ? { mentions } : {}),
    ...(botMeta ? { botMeta } : {}),
    envelopeId: String(row.envelope_id),
    deliveryState: parseDeliveryState(String(row.delivery_state)),
    transport: parseActiveTransport(String(row.transport)),
    createdAt: String(row.created_at)
  }
}

export function mapPrivateBotPermissionRow(
  row: Record<string, unknown>
): PrivateBotPermissionRecord {
  const avatar = parseBotAvatarJson(row.avatar_json)
  return {
    peerEndpointId: parseP2pEndpointId(String(row.peer_endpoint_id)).canonical,
    botId: String(row.bot_id),
    ownerEndpointId: parseP2pEndpointId(String(row.owner_endpoint_id)).canonical,
    botName: String(row.bot_name),
    mentionableBy: row.mentionable_by === 'members' ? 'members' : 'owner',
    ...(avatar ? { avatar } : {}),
    updatedAt: String(row.updated_at)
  }
}

export function mapPrivateOutboxRow(row: Record<string, unknown>): PrivateOutboxRecord {
  const envelopeRaw: unknown = JSON.parse(String(row.envelope_json))
  return {
    envelopeId: String(row.envelope_id),
    peerEndpointId: parseP2pEndpointId(String(row.peer_endpoint_id)).canonical,
    messageId: row.message_id === null ? null : String(row.message_id),
    envelope: P2pEncryptedEnvelopeSchema.parse(envelopeRaw),
    attempts: Number(row.attempts),
    lastError: row.last_error === null ? null : String(row.last_error),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }
}
