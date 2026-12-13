import { randomUUID } from 'node:crypto'
import { encodeBase64 } from '../../shared/p2p/p2p-crypto'
import type { EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import type { P2pEndpointId, PeerTrustState } from '../../shared/p2p/p2p-endpoint'

export type P2pPeerStatus = {
  localEndpointId: P2pEndpointId
  peerEndpointId?: P2pEndpointId
  activeTransport: P2pActiveTransport
  trustState: PeerTrustState
  pendingOutboxCount: number
  peerPrivateActive: boolean
}

export type P2pPrivateServiceOptions = {
  localEndpointId: P2pEndpointId
  store: P2pStoreDb
  transportMux: P2pTransportMux
  keyDirectory?: P2pKeyDirectoryClient
  relayHints?: string[]
  initialOpkCount?: number
  now?: () => Date
}
import { ratchetDecrypt, ratchetEncrypt } from '../../shared/p2p/p2p-ratchet'
import {
  buildEnvelopeAssociatedData,
  decodeInnerPayload,
  encodeInnerPayload,
  P2P_PROTOCOL_VERSION,
  P2pEncryptedEnvelopeSchema,
  type P2pActiveTransport,
  type P2pBotMessageMeta,
  type P2pEncryptedEnvelope,
  type P2pInnerPayload,
  type P2pMessageMention,
  type P2pX3dhInitHeader
} from '../../shared/p2p/p2p-wire'
import type { P2pKeyDirectoryClient } from './p2p-key-directory-client'
import {
  acceptX3dhRatchetSession,
  checkOrPinPeerBundle,
  checkPeerPinOrThrow,
  initiateX3dhRatchetSession,
  P2pKeyChangedError
} from './p2p-session-handshake'
import type { LocalP2pIdentityRecord, P2pStoreDb, PrivateMessageRecord } from './p2p-store-db'
import type { P2pTransportMux } from './p2p-transport-mux'

export type P2pPipelineContext = {
  localEndpointId: P2pEndpointId
  store: P2pStoreDb
  transportMux: P2pTransportMux
  keyDirectory?: P2pKeyDirectoryClient
  getLocalIdentity: () => LocalP2pIdentityRecord
  now: () => Date
}

export async function sendEncryptedPayload(
  ctx: P2pPipelineContext,
  peerId: P2pEndpointId,
  payload: P2pInnerPayload,
  options?: {
    peerBundle?: EndpointKeyBundle
    allowRelay?: boolean
    messageMeta?: {
      messageId: string
      body: string
      replyToMessageId?: string
      threadId?: string
      senderKind?: 'person' | 'bot'
      mentions?: P2pMessageMention[]
      botMeta?: P2pBotMessageMeta | null
    }
  }
): Promise<{ envelopeId: string; delivered: boolean; activeTransport: P2pActiveTransport }> {
  const existingPin = ctx.store.getPeerIdentity(peerId)
  if (existingPin?.trustState === 'KEY_CHANGED') {
    throw new P2pKeyChangedError(
      peerId,
      existingPin.identityEd25519Pub,
      existingPin.observedNewEd25519Pub ?? ''
    )
  }

  const nowIso = ctx.now().toISOString()
  let ratchetState = ctx.store.getRatchetSession(peerId)
  let x3dhInit: P2pX3dhInitHeader | undefined

  if (!ratchetState) {
    const bundle = options?.peerBundle ?? (await ctx.keyDirectory?.fetchKeyBundle(peerId)) ?? null
    if (!bundle) {
      throw new Error(`Unable to establish private session: no key bundle found for ${peerId}`)
    }
    checkOrPinPeerBundle(ctx.store, peerId, bundle, nowIso)
    const initiated = initiateX3dhRatchetSession(ctx.getLocalIdentity(), bundle)
    ratchetState = initiated.ratchetState
    x3dhInit = initiated.x3dhInit
  } else if (options?.peerBundle) {
    checkOrPinPeerBundle(ctx.store, peerId, options.peerBundle, nowIso)
  }

  const aad = buildEnvelopeAssociatedData(ctx.localEndpointId, peerId)
  const { nextState, header, ciphertext, nonce } = ratchetEncrypt(
    ratchetState,
    encodeInnerPayload(payload),
    aad
  )
  const envelopeId = randomUUID()
  const envelope: P2pEncryptedEnvelope = {
    v: P2P_PROTOCOL_VERSION,
    envelopeId,
    senderEndpointId: ctx.localEndpointId,
    recipientEndpointId: peerId,
    sentAt: nowIso,
    x3dhInit,
    ratchetHeader: header,
    nonceBase64: encodeBase64(nonce),
    ciphertextBase64: encodeBase64(ciphertext)
  }

  const outgoingMessage: PrivateMessageRecord | undefined = options?.messageMeta
    ? {
        messageId: options.messageMeta.messageId,
        peerEndpointId: peerId,
        direction: 'outgoing',
        senderEndpointId: ctx.localEndpointId,
        recipientEndpointId: peerId,
        body: options.messageMeta.body,
        replyToMessageId: options.messageMeta.replyToMessageId ?? null,
        ...(options.messageMeta.threadId ? { threadId: options.messageMeta.threadId } : {}),
        senderKind: options.messageMeta.senderKind ?? 'person',
        ...(options.messageMeta.mentions?.length ? { mentions: options.messageMeta.mentions } : {}),
        ...(options.messageMeta.botMeta ? { botMeta: options.messageMeta.botMeta } : {}),
        envelopeId,
        deliveryState: 'queued_offline',
        transport: 'offline_queued',
        createdAt: nowIso
      }
    : undefined

  ctx.store.commitOutgoingEnvelope({
    peerEndpointId: peerId,
    nextRatchetState: nextState,
    envelope,
    message: outgoingMessage,
    nowIso
  })

  const sendResult = await ctx.transportMux.sendEnvelope(peerId, envelope, {
    allowRelay: options?.allowRelay ?? true
  })
  if (sendResult.delivered) {
    ctx.store.markOutboxDelivered(
      envelopeId,
      sendResult.activeTransport,
      outgoingMessage?.messageId
    )
  } else {
    ctx.store.recordOutboxAttemptFailure(
      envelopeId,
      sendResult.reason ?? 'PEER_OFFLINE',
      ctx.now().toISOString()
    )
  }

  return {
    envelopeId,
    delivered: sendResult.delivered,
    activeTransport: sendResult.activeTransport
  }
}

export async function receiveEncryptedEnvelope(
  ctx: P2pPipelineContext,
  rawEnvelope: P2pEncryptedEnvelope,
  transport: P2pActiveTransport
): Promise<{
  peerId: P2pEndpointId
  payload: P2pInnerPayload
  message?: PrivateMessageRecord
} | null> {
  const envelope = P2pEncryptedEnvelopeSchema.parse(rawEnvelope)
  if (envelope.recipientEndpointId !== ctx.localEndpointId) {
    throw new Error(`Envelope recipient mismatch: ${envelope.recipientEndpointId}`)
  }
  const peerId = envelope.senderEndpointId
  const nowIso = ctx.now().toISOString()
  let ratchetState = ctx.store.getRatchetSession(peerId)

  if (!ratchetState) {
    if (!envelope.x3dhInit) {
      throw new Error(`Missing X3DH init header for new session with ${peerId}`)
    }
    ratchetState = acceptX3dhRatchetSession({
      store: ctx.store,
      local: ctx.getLocalIdentity(),
      peerId,
      init: envelope.x3dhInit,
      nowIso
    })
  } else if (envelope.x3dhInit) {
    checkPeerPinOrThrow(ctx.store, peerId, envelope.x3dhInit.senderIdentityEd25519Pub, nowIso)
  }

  const aad = buildEnvelopeAssociatedData(peerId, ctx.localEndpointId)
  const ciphertext = new Uint8Array(Buffer.from(envelope.ciphertextBase64, 'base64'))
  const nonce = new Uint8Array(Buffer.from(envelope.nonceBase64, 'base64'))

  let decrypted: ReturnType<typeof ratchetDecrypt>
  try {
    decrypted = ratchetDecrypt(ratchetState, envelope.ratchetHeader, ciphertext, nonce, aad)
  } catch (err) {
    // Recover from simultaneous X3DH initiation or peer ratchet reset when identity key matches.
    if (!envelope.x3dhInit) {
      throw err
    }
    const reaccepted = acceptX3dhRatchetSession({
      store: ctx.store,
      local: ctx.getLocalIdentity(),
      peerId,
      init: envelope.x3dhInit,
      nowIso
    })
    decrypted = ratchetDecrypt(reaccepted, envelope.ratchetHeader, ciphertext, nonce, aad)
  }
  const { nextState, plaintext } = decrypted
  const payload = decodeInnerPayload(plaintext)
  const incomingMsg: PrivateMessageRecord | undefined =
    payload.type === 'p2p.chat.message'
      ? {
          messageId: payload.messageId,
          peerEndpointId: peerId,
          direction: 'incoming',
          senderEndpointId: peerId,
          recipientEndpointId: ctx.localEndpointId,
          body: payload.body,
          replyToMessageId: payload.replyToMessageId ?? null,
          ...(payload.threadId ? { threadId: payload.threadId } : {}),
          senderKind: payload.senderKind ?? 'person',
          ...(payload.mentions?.length ? { mentions: payload.mentions } : {}),
          ...(payload.botMeta ? { botMeta: payload.botMeta } : {}),
          envelopeId: envelope.envelopeId,
          deliveryState: 'received',
          transport,
          createdAt: payload.createdAt
        }
      : undefined

  const committed = ctx.store.commitIncomingEnvelope({
    peerEndpointId: peerId,
    envelopeId: envelope.envelopeId,
    nextRatchetState: nextState,
    message: incomingMsg,
    nowIso
  })
  return committed ? { peerId, payload, message: incomingMsg } : null
}

export function buildPublicKeyBundleFromIdentity(
  id: LocalP2pIdentityRecord,
  includeOpk = true
): EndpointKeyBundle {
  const opk = includeOpk ? id.secrets.oneTimePreKeys[0] : undefined
  return {
    endpointId: id.endpointId,
    identityEd25519Pub: id.identityEd25519Pub,
    identityX25519Pub: id.identityX25519Pub,
    signedPreKeyId: id.signedPreKeyId,
    signedPreKeyPub: id.signedPreKeyPub,
    signedPreKeySig: id.signedPreKeySig,
    oneTimePreKey: opk ? { id: opk.id, publicKeyBase64: opk.publicKeyBase64 } : undefined,
    relayHints: id.relayHints,
    updatedAt: id.updatedAt
  }
}

export async function publishIdentityKeyBundle(
  keyDirectory: P2pKeyDirectoryClient | undefined,
  id: LocalP2pIdentityRecord
): Promise<void> {
  if (!keyDirectory) {
    return
  }
  await keyDirectory.publishKeyBundle({
    endpointId: id.endpointId,
    identityEd25519Pub: id.identityEd25519Pub,
    identityX25519Pub: id.identityX25519Pub,
    signedPreKeyId: id.signedPreKeyId,
    signedPreKeyPub: id.signedPreKeyPub,
    signedPreKeySig: id.signedPreKeySig,
    oneTimePreKeys: id.secrets.oneTimePreKeys.map((opk) => ({
      id: opk.id,
      publicKeyBase64: opk.publicKeyBase64
    })),
    relayHints: id.relayHints
  })
}

export async function flushPeerOutbox(
  ctx: P2pPipelineContext,
  peerId: P2pEndpointId
): Promise<{ flushed: number; remaining: number }> {
  let flushed = 0
  for (const item of ctx.store.listOutboxForPeer(peerId)) {
    const result = await ctx.transportMux.sendEnvelope(peerId, item.envelope)
    if (result.delivered) {
      ctx.store.markOutboxDelivered(item.envelopeId, result.activeTransport, item.messageId)
      flushed += 1
    } else {
      ctx.store.recordOutboxAttemptFailure(
        item.envelopeId,
        result.reason ?? 'PEER_OFFLINE',
        ctx.now().toISOString()
      )
      break
    }
  }
  return { flushed, remaining: ctx.store.countPendingOutbox(peerId) }
}
