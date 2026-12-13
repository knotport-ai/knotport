import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { P2pPushEvent, P2pReceivedFile } from '../../shared/p2p/p2p-events'
import type {
  P2pActiveTransport,
  P2pEncryptedEnvelope,
  P2pInnerPayload
} from '../../shared/p2p/p2p-wire'
import type { CompletedPrivateFile, P2pFileAssembler } from './p2p-file-transfer'
import type { P2pStoreDb, PrivateBotPermissionRecord, PrivateMessageRecord } from './p2p-store-db'
import type { P2pTransportMux } from './p2p-transport-mux'

export function bindP2pTransportEvents(input: {
  transportMux: P2pTransportMux
  store: P2pStoreDb
  onEnvelope: (envelope: P2pEncryptedEnvelope, transport: P2pActiveTransport) => Promise<unknown>
  flushOutbox: (peerEndpointId: P2pEndpointId) => Promise<{ flushed: number; remaining: number }>
  emitEvent: (event: P2pPushEvent) => void
}): (() => void)[] {
  const { transportMux, store, onEnvelope, flushOutbox, emitEvent } = input
  return [
    transportMux.onEnvelope((envelope, transport) => {
      void onEnvelope(envelope, transport).catch(() => {})
    }),
    transportMux.onPeerOnline((peerEndpointId) => {
      void flushOutbox(peerEndpointId)
        .then((res) => {
          if (res.flushed > 0) {
            emitEvent({
              kind: 'peer_status',
              peerEndpointId,
              activeTransport: transportMux.getActiveTransport(peerEndpointId),
              online: true,
              pendingOutboxCount: res.remaining,
              flushedCount: res.flushed
            })
          }
        })
        .catch(() => {})
    }),
    transportMux.onPeerStatus((peerEndpointId, online, activeTransport) => {
      emitEvent({
        kind: 'peer_status',
        peerEndpointId,
        activeTransport,
        online,
        pendingOutboxCount: store.countPendingOutbox(peerEndpointId)
      })
    })
  ]
}

export function dispatchIncomingP2pPayload(input: {
  peerId: P2pEndpointId
  payload: P2pInnerPayload
  message?: PrivateMessageRecord | null
  transport: P2pActiveTransport
  store?: P2pStoreDb
  peerSessionActive: Map<P2pEndpointId, boolean>
  fileAssembler: P2pFileAssembler
  recordCompletedFile: (metadata: P2pReceivedFile, file: CompletedPrivateFile) => boolean
  fileListeners: ReadonlySet<
    (event: { peerEndpointId: P2pEndpointId; file: CompletedPrivateFile }) => void
  >
  payloadListeners: ReadonlySet<
    (event: {
      peerEndpointId: P2pEndpointId
      payload: P2pInnerPayload
      transport: P2pActiveTransport
    }) => void
  >
  emitEvent: (event: P2pPushEvent) => void
  now: () => Date
}): void {
  const {
    peerId,
    payload,
    message,
    transport,
    store,
    peerSessionActive,
    fileAssembler,
    recordCompletedFile,
    fileListeners,
    payloadListeners,
    emitEvent,
    now
  } = input

  if (payload.type === 'p2p.session.state' || payload.type === 'p2p.session.invite') {
    const peerActive = payload.type === 'p2p.session.invite' ? true : payload.active
    peerSessionActive.set(peerId, peerActive)
    emitEvent({
      kind: 'session_state',
      peerEndpointId: peerId,
      peerActive,
      activeTransport: transport,
      updatedAt: payload.updatedAt
    })
  }
  if (payload.type === 'p2p.chat.message' && message) {
    peerSessionActive.set(peerId, true)
    emitEvent({
      kind: 'message_received',
      peerEndpointId: peerId,
      message,
      activeTransport: transport
    })
  }
  if (payload.type === 'p2p.bot.status') {
    emitEvent({
      kind: 'bot_run_status',
      peerEndpointId: peerId,
      run: {
        runId: payload.runId,
        botId: payload.botId,
        botName: payload.botName,
        ownerEndpointId: payload.ownerEndpointId,
        ...(payload.avatar ? { avatar: payload.avatar } : {}),
        state: payload.state,
        stepLabel: payload.stepLabel ?? null,
        ...(payload.threadId ? { threadId: payload.threadId } : {}),
        ...(payload.triggerMessageId ? { triggerMessageId: payload.triggerMessageId } : {}),
        startedAt: payload.startedAt,
        updatedAt: payload.updatedAt
      }
    })
  }
  if (payload.type === 'p2p.bot.permission' && payload.ownerEndpointId === peerId) {
    const record: PrivateBotPermissionRecord = {
      peerEndpointId: peerId,
      botId: payload.botId,
      ownerEndpointId: peerId,
      botName: payload.botName,
      mentionableBy: payload.mentionableBy,
      ...(payload.avatar ? { avatar: payload.avatar } : {}),
      updatedAt: payload.updatedAt
    }
    store?.upsertPrivateBotPermission(record)
    emitEvent({
      kind: 'bot_permission',
      peerEndpointId: peerId,
      bot: record
    })
  }
  const completed =
    payload.type === 'p2p.file.manifest'
      ? fileAssembler.registerManifest(payload, peerId)
      : payload.type === 'p2p.file.chunk'
        ? fileAssembler.addChunk(payload, peerId)
        : null
  if (completed) {
    const metadata: P2pReceivedFile = {
      kind: 'file_received',
      peerEndpointId: peerId,
      transferId: completed.transferId,
      fileName: completed.fileName,
      mimeType: completed.mimeType,
      totalBytes: completed.totalBytes,
      fileSha256: completed.fileSha256,
      activeTransport: transport,
      createdAt: now().toISOString()
    }
    if (recordCompletedFile(metadata, completed)) {
      peerSessionActive.set(peerId, true)
      for (const listener of fileListeners) {
        listener({ peerEndpointId: peerId, file: completed })
      }
      emitEvent(metadata)
    }
  }
  for (const listener of payloadListeners) {
    listener({ peerEndpointId: peerId, payload, transport })
  }
}
