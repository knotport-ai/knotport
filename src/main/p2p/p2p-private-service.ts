import type { EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import { parseP2pEndpointId, type P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type {
  P2pActiveTransport,
  P2pEncryptedEnvelope,
  P2pInnerPayload
} from '../../shared/p2p/p2p-wire'
import type { P2pPushEvent, P2pReceivedFile } from '../../shared/p2p/p2p-events'
import {
  buildPublicKeyBundleFromIdentity,
  flushPeerOutbox,
  publishIdentityKeyBundle,
  receiveEncryptedEnvelope,
  sendEncryptedPayload,
  type P2pPeerStatus,
  type P2pPipelineContext,
  type P2pPrivateServiceOptions
} from './p2p-envelope-pipeline'
import {
  dispatchPrivateFileTransfer,
  P2pFileAssembler,
  type CompletedPrivateFile,
  type SendPrivateFileInput
} from './p2p-file-transfer'
import type { P2pKeyDirectoryClient } from './p2p-key-directory-client'
import {
  computePeerSafetyFingerprint,
  ensureLocalIdentityRecord,
  verifyPeerKeyInStore,
  type P2pSafetyFingerprintInfo
} from './p2p-session-handshake'
import type {
  LocalP2pIdentityRecord,
  P2pStoreDb,
  PinnedPeerIdentityRecord,
  PrivateBotPermissionRecord,
  PrivateMessageRecord
} from './p2p-store-db'
import {
  dispatchPrivateBotPermission,
  dispatchPrivateBotReply,
  dispatchPrivateBotRunStatus,
  dispatchPrivateChatMessage
} from './p2p-private-service-bots'
import { bindP2pTransportEvents, dispatchIncomingP2pPayload } from './p2p-private-service-events'
import { ReceivedPrivateFiles } from './received-private-files'
import type { P2pTransportMux } from './p2p-transport-mux'

export { P2pKeyChangedError, type P2pSafetyFingerprintInfo } from './p2p-session-handshake'
export type { SendPrivateFileInput } from './p2p-file-transfer'
export type { P2pPeerStatus, P2pPrivateServiceOptions } from './p2p-envelope-pipeline'

type PayloadListener = (e: {
  peerEndpointId: P2pEndpointId
  payload: P2pInnerPayload
  transport: P2pActiveTransport
}) => void
type FileListener = (e: { peerEndpointId: P2pEndpointId; file: CompletedPrivateFile }) => void
type OutgoingMessageListener = (e: {
  peerEndpointId: P2pEndpointId
  message: PrivateMessageRecord
}) => void

/** Coordinates 1:1 Private Mode across `person | bot | agent` endpoints (zero cloud leakage). */
export class P2pPrivateService {
  private readonly localEndpointId: P2pEndpointId
  private readonly store: P2pStoreDb
  private readonly transportMux: P2pTransportMux
  private readonly keyDirectory?: P2pKeyDirectoryClient
  private readonly relayHints: string[]
  private readonly now: () => Date
  private readonly pipelineCtx: P2pPipelineContext
  private readonly fileAssembler = new P2pFileAssembler()
  private readonly completedFiles = new ReceivedPrivateFiles()
  private disposed = false
  private readonly payloadListeners = new Set<PayloadListener>()
  private readonly fileListeners = new Set<FileListener>()
  private readonly outgoingMessageListeners = new Set<OutgoingMessageListener>()
  private readonly eventListeners = new Set<(event: P2pPushEvent) => void>()
  private readonly peerSessionActive = new Map<P2pEndpointId, boolean>()
  private readonly unsubs: (() => void)[]

  constructor(options: P2pPrivateServiceOptions) {
    this.localEndpointId = parseP2pEndpointId(options.localEndpointId).canonical
    this.store = options.store
    this.transportMux = options.transportMux
    this.keyDirectory = options.keyDirectory
    this.relayHints = options.relayHints ?? []
    this.now = options.now ?? (() => new Date())
    this.pipelineCtx = {
      localEndpointId: this.localEndpointId,
      store: this.store,
      transportMux: this.transportMux,
      keyDirectory: this.keyDirectory,
      getLocalIdentity: () => this.getLocalIdentity(),
      now: this.now
    }
    ensureLocalIdentityRecord({
      store: this.store,
      localEndpointId: this.localEndpointId,
      relayHints: this.relayHints,
      initialOpkCount: options.initialOpkCount ?? 8,
      nowIso: this.now().toISOString()
    })
    this.unsubs = bindP2pTransportEvents({
      transportMux: this.transportMux,
      store: this.store,
      onEnvelope: (envelope, transport) => this.handleIncomingEnvelope(envelope, transport),
      flushOutbox: (peerEndpointId) => this.flushOutbox(peerEndpointId),
      emitEvent: (event) => this.emitEvent(event)
    })
  }

  dispose(): void {
    this.disposed = true
    for (const unsub of this.unsubs) {
      unsub()
    }
    this.completedFiles.clear()
  }

  getLocalEndpointId(): P2pEndpointId {
    return this.localEndpointId
  }

  getLocalIdentity(): LocalP2pIdentityRecord {
    return ensureLocalIdentityRecord({
      store: this.store,
      localEndpointId: this.localEndpointId,
      relayHints: this.relayHints,
      initialOpkCount: 8,
      nowIso: this.now().toISOString()
    })
  }

  getPublicKeyBundle(includeOpk = true): EndpointKeyBundle {
    return buildPublicKeyBundleFromIdentity(this.getLocalIdentity(), includeOpk)
  }

  async publishLocalKeyBundle(): Promise<void> {
    await publishIdentityKeyBundle(this.keyDirectory, this.getLocalIdentity())
  }

  onPayload(listener: PayloadListener): () => void {
    this.payloadListeners.add(listener)
    return () => this.payloadListeners.delete(listener)
  }

  onFileReceived(listener: FileListener): () => void {
    this.fileListeners.add(listener)
    return () => this.fileListeners.delete(listener)
  }

  onOutgoingMessage(listener: OutgoingMessageListener): () => void {
    this.outgoingMessageListeners.add(listener)
    return () => this.outgoingMessageListeners.delete(listener)
  }

  onEvent(listener: (event: P2pPushEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  private emitEvent(event: P2pPushEvent): void {
    for (const listener of this.eventListeners) {
      listener(event)
    }
  }

  listReceivedFiles(peerEndpointId: P2pEndpointId): P2pReceivedFile[] {
    return this.completedFiles.list(peerEndpointId)
  }

  getReceivedFile(peerEndpointId: P2pEndpointId, transferId: string): CompletedPrivateFile | null {
    return this.completedFiles.get(peerEndpointId, transferId)
  }

  getStatus(peerEndpointId?: P2pEndpointId): P2pPeerStatus {
    const canonicalPeer = peerEndpointId ? parseP2pEndpointId(peerEndpointId).canonical : undefined
    const peerRecord = canonicalPeer ? this.store.getPeerIdentity(canonicalPeer) : null
    return {
      localEndpointId: this.localEndpointId,
      peerEndpointId: canonicalPeer,
      activeTransport: canonicalPeer
        ? this.transportMux.getActiveTransport(canonicalPeer)
        : 'offline_queued',
      trustState: peerRecord?.trustState ?? 'UNPINNED',
      pendingOutboxCount: this.store.countPendingOutbox(canonicalPeer),
      peerPrivateActive: canonicalPeer
        ? (this.peerSessionActive.get(canonicalPeer) ?? false)
        : false
    }
  }

  async getStatusLive(peerEndpointId?: P2pEndpointId): Promise<P2pPeerStatus> {
    if (!peerEndpointId) {
      return this.getStatus()
    }
    const canonicalPeer = parseP2pEndpointId(peerEndpointId).canonical
    await this.transportMux.refreshPeerReachability(canonicalPeer)
    return this.getStatus(canonicalPeer)
  }

  getSafetyFingerprint(peerEndpointId: P2pEndpointId): P2pSafetyFingerprintInfo {
    const canonicalPeer = parseP2pEndpointId(peerEndpointId).canonical
    const peer = this.store.getPeerIdentity(canonicalPeer)
    if (!peer) {
      throw new Error(`No pinned identity key found for peer ${canonicalPeer}`)
    }
    return computePeerSafetyFingerprint(this.getLocalIdentity(), peer)
  }

  verifyPeerKey(
    peerEndpointId: P2pEndpointId,
    options?: { acceptKeyChange?: boolean; newIdentityX25519Pub?: string }
  ): PinnedPeerIdentityRecord {
    return verifyPeerKeyInStore(
      this.store,
      parseP2pEndpointId(peerEndpointId).canonical,
      this.now().toISOString(),
      options
    )
  }

  listPrivateMessages(peerEndpointId: P2pEndpointId, limit = 100): PrivateMessageRecord[] {
    return this.store.listPrivateMessages(parseP2pEndpointId(peerEndpointId).canonical, limit)
  }

  listPrivateBots(peerEndpointId: P2pEndpointId): PrivateBotPermissionRecord[] {
    return this.store.listPrivateBotPermissions(parseP2pEndpointId(peerEndpointId).canonical)
  }

  getPrivateBotPermission(
    peerEndpointId: P2pEndpointId,
    botId: string
  ): PrivateBotPermissionRecord | null {
    return this.store.getPrivateBotPermission(parseP2pEndpointId(peerEndpointId).canonical, botId)
  }

  setPrivateBotPermission(params: Parameters<typeof dispatchPrivateBotPermission>[2]) {
    return dispatchPrivateBotPermission(this.pipelineCtx, (e) => this.emitEvent(e), params)
  }

  async sendPrivateMessage(params: Parameters<typeof dispatchPrivateChatMessage>[1]) {
    const res = await dispatchPrivateChatMessage(this.pipelineCtx, params)
    for (const listener of this.outgoingMessageListeners) {
      listener({ peerEndpointId: res.peerId, message: res.message })
    }
    return { message: res.message, activeTransport: res.activeTransport, delivered: res.delivered }
  }

  sendPrivateBotReply(params: Parameters<typeof dispatchPrivateBotReply>[2]) {
    return dispatchPrivateBotReply(this.pipelineCtx, (e) => this.emitEvent(e), params)
  }

  emitBotRunStatus(params: Parameters<typeof dispatchPrivateBotRunStatus>[2]): Promise<void> {
    return dispatchPrivateBotRunStatus(this.pipelineCtx, (e) => this.emitEvent(e), params)
  }

  async sendPrivateFile(input: SendPrivateFileInput & { peerBundle?: EndpointKeyBundle }) {
    const peerId = parseP2pEndpointId(input.peerEndpointId).canonical
    return await dispatchPrivateFileTransfer({
      peerId,
      input,
      selectedTransport: this.transportMux.selectTransportForPeer(peerId),
      nowIso: this.now().toISOString(),
      sendPayload: (payload, opts) => sendEncryptedPayload(this.pipelineCtx, peerId, payload, opts)
    })
  }

  async notifySessionState(params: {
    peerEndpointId: P2pEndpointId
    active: boolean
    peerBundle?: EndpointKeyBundle
  }) {
    const peerId = parseP2pEndpointId(params.peerEndpointId).canonical
    return await sendEncryptedPayload(
      this.pipelineCtx,
      peerId,
      { type: 'p2p.session.state', active: params.active, updatedAt: this.now().toISOString() },
      { peerBundle: params.peerBundle }
    )
  }

  async notifySessionOpen(peerEndpointId: P2pEndpointId, peerBundle?: EndpointKeyBundle) {
    return await this.notifySessionState({ peerEndpointId, active: true, peerBundle })
  }

  async sendTypedPayload(
    peerEndpointId: P2pEndpointId,
    payload: P2pInnerPayload,
    peerBundle?: EndpointKeyBundle
  ) {
    return await sendEncryptedPayload(
      this.pipelineCtx,
      parseP2pEndpointId(peerEndpointId).canonical,
      payload,
      { peerBundle }
    )
  }

  async flushOutbox(peerEndpointId: P2pEndpointId) {
    return await flushPeerOutbox(this.pipelineCtx, parseP2pEndpointId(peerEndpointId).canonical)
  }

  async handleIncomingEnvelope(rawEnvelope: P2pEncryptedEnvelope, transport: P2pActiveTransport) {
    const received = await receiveEncryptedEnvelope(this.pipelineCtx, rawEnvelope, transport)
    if (!received || this.disposed) {
      return null
    }
    dispatchIncomingP2pPayload({
      peerId: received.peerId,
      payload: received.payload,
      message: received.message,
      transport,
      store: this.store,
      peerSessionActive: this.peerSessionActive,
      fileAssembler: this.fileAssembler,
      recordCompletedFile: (metadata, file) => this.completedFiles.add(metadata, file),
      fileListeners: this.fileListeners,
      payloadListeners: this.payloadListeners,
      emitEvent: (event) => this.emitEvent(event),
      now: this.now
    })
    return received.payload
  }
}
