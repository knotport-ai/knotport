import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import {
  MAX_RELAY_FILE_BYTES,
  type P2pActiveTransport,
  type P2pEncryptedEnvelope
} from '../../shared/p2p/p2p-wire'

export type P2pTransportErrorCode =
  | 'FILE_REQUIRES_DIRECT_TRANSPORT'
  | 'PEER_OFFLINE'
  | 'RELAY_AUTH_FAILED'
  | 'RELAY_DISCONNECTED'

export class P2pTransportError extends Error {
  readonly code: P2pTransportErrorCode

  constructor(code: P2pTransportErrorCode, message: string) {
    super(message)
    this.name = 'P2pTransportError'
    this.code = code
  }
}

export type TransportSendResult = {
  delivered: boolean
  activeTransport: P2pActiveTransport
  reason?: 'PEER_OFFLINE' | 'UNREACHABLE'
}

export type P2pTransportChannel = {
  readonly kind: 'direct_lan' | 'direct_wan' | 'stateless_relay'
  isPeerReachable(peerEndpointId: P2pEndpointId): boolean
  checkPeerOnline?(peerEndpointId: P2pEndpointId): Promise<boolean | null>
  sendEnvelope(
    peerEndpointId: P2pEndpointId,
    envelope: P2pEncryptedEnvelope
  ): Promise<{ delivered: boolean; reason?: 'PEER_OFFLINE' | 'UNREACHABLE' }>
  onEnvelope(
    handler: (envelope: P2pEncryptedEnvelope, fromTransport: P2pActiveTransport) => void
  ): void
  onPeerOnline?(handler: (peerEndpointId: P2pEndpointId) => void): void
  onPeerStatus?(handler: (peerEndpointId: P2pEndpointId, online: boolean) => void): void
  close?(): Promise<void> | void
}

/**
 * Enforces the locked owner file transfer transport policy:
 * - <= 100 MiB: allowed over direct or stateless relay.
 * - > 100 MiB: strictly direct-only; rejects stateless relay fallback explicitly.
 */
export function assertFileTransferTransportAllowed(
  totalBytes: number,
  transport: P2pActiveTransport
): void {
  if (totalBytes <= MAX_RELAY_FILE_BYTES) {
    return
  }
  if (transport === 'direct_lan' || transport === 'direct_wan') {
    return
  }
  throw new P2pTransportError(
    'FILE_REQUIRES_DIRECT_TRANSPORT',
    `Private file transfer of ${totalBytes} bytes exceeds the ${MAX_RELAY_FILE_BYTES}-byte stateless relay cap and requires a direct peer-to-peer connection.`
  )
}

/**
 * Direct-first transport multiplexer (`direct_lan` -> `direct_wan` -> `stateless_relay`).
 * Reports explicit `activeTransport` and never falls back to centralized cloud chat.
 */
export class P2pTransportMux {
  private readonly channels: Partial<
    Record<'direct_lan' | 'direct_wan' | 'stateless_relay', P2pTransportChannel>
  > = {}
  private readonly envelopeListeners = new Set<
    (envelope: P2pEncryptedEnvelope, transport: P2pActiveTransport) => void
  >()
  private readonly peerOnlineListeners = new Set<(peerEndpointId: P2pEndpointId) => void>()
  private readonly peerStatusListeners = new Set<
    (peerEndpointId: P2pEndpointId, online: boolean, activeTransport: P2pActiveTransport) => void
  >()
  private readonly lastActiveTransportByPeer = new Map<P2pEndpointId, P2pActiveTransport>()

  registerChannel(channel: P2pTransportChannel): void {
    this.channels[channel.kind] = channel
    channel.onEnvelope((envelope, fromTransport) => {
      this.lastActiveTransportByPeer.set(envelope.senderEndpointId, fromTransport)
      for (const listener of this.envelopeListeners) {
        listener(envelope, fromTransport)
      }
    })
    channel.onPeerOnline?.((peerEndpointId) => {
      this.lastActiveTransportByPeer.set(peerEndpointId, channel.kind)
      for (const listener of this.peerOnlineListeners) {
        listener(peerEndpointId)
      }
    })
    channel.onPeerStatus?.((peerEndpointId, online) => {
      const nextTransport = online ? this.selectTransportForPeer(peerEndpointId) : 'offline_queued'
      this.lastActiveTransportByPeer.set(peerEndpointId, nextTransport)
      for (const listener of this.peerStatusListeners) {
        listener(peerEndpointId, online, nextTransport)
      }
    })
  }

  onEnvelope(
    listener: (envelope: P2pEncryptedEnvelope, transport: P2pActiveTransport) => void
  ): () => void {
    this.envelopeListeners.add(listener)
    return () => {
      this.envelopeListeners.delete(listener)
    }
  }

  onPeerOnline(listener: (peerEndpointId: P2pEndpointId) => void): () => void {
    this.peerOnlineListeners.add(listener)
    return () => {
      this.peerOnlineListeners.delete(listener)
    }
  }

  onPeerStatus(
    listener: (
      peerEndpointId: P2pEndpointId,
      online: boolean,
      activeTransport: P2pActiveTransport
    ) => void
  ): () => void {
    this.peerStatusListeners.add(listener)
    return () => {
      this.peerStatusListeners.delete(listener)
    }
  }

  async refreshPeerReachability(peerEndpointId: P2pEndpointId): Promise<P2pActiveTransport> {
    const directOrder: readonly ('direct_lan' | 'direct_wan')[] = ['direct_lan', 'direct_wan']
    for (const kind of directOrder) {
      const ch = this.channels[kind]
      if (ch?.isPeerReachable(peerEndpointId)) {
        this.lastActiveTransportByPeer.set(peerEndpointId, kind)
        return kind
      }
    }
    const relay = this.channels.stateless_relay
    if (relay?.checkPeerOnline) {
      const online = await relay.checkPeerOnline(peerEndpointId)
      if (online === true) {
        this.lastActiveTransportByPeer.set(peerEndpointId, 'stateless_relay')
        return 'stateless_relay'
      }
      if (online === false) {
        this.lastActiveTransportByPeer.set(peerEndpointId, 'offline_queued')
        return 'offline_queued'
      }
    }
    return this.getActiveTransport(peerEndpointId)
  }

  selectTransportForPeer(peerEndpointId: P2pEndpointId): P2pActiveTransport {
    const order: readonly ('direct_lan' | 'direct_wan' | 'stateless_relay')[] = [
      'direct_lan',
      'direct_wan',
      'stateless_relay'
    ]
    for (const kind of order) {
      const ch = this.channels[kind]
      if (ch?.isPeerReachable(peerEndpointId)) {
        return kind
      }
    }
    return 'offline_queued'
  }

  getActiveTransport(peerEndpointId: P2pEndpointId): P2pActiveTransport {
    const live = this.selectTransportForPeer(peerEndpointId)
    if (live === 'offline_queued') {
      return 'offline_queued'
    }
    const last = this.lastActiveTransportByPeer.get(peerEndpointId)
    if (live === 'stateless_relay' && last === 'offline_queued') {
      const relay = this.channels.stateless_relay
      if (!relay?.checkPeerOnline) {
        return 'offline_queued'
      }
    }
    return live
  }

  async sendEnvelope(
    peerEndpointId: P2pEndpointId,
    envelope: P2pEncryptedEnvelope,
    options?: { allowRelay?: boolean }
  ): Promise<TransportSendResult> {
    const allowRelay = options?.allowRelay ?? true
    const order: readonly ('direct_lan' | 'direct_wan' | 'stateless_relay')[] = allowRelay
      ? ['direct_lan', 'direct_wan', 'stateless_relay']
      : ['direct_lan', 'direct_wan']

    for (const kind of order) {
      const channel = this.channels[kind]
      if (!channel || !channel.isPeerReachable(peerEndpointId)) {
        continue
      }
      const res = await channel.sendEnvelope(peerEndpointId, envelope)
      if (res.delivered) {
        this.lastActiveTransportByPeer.set(peerEndpointId, kind)
        return { delivered: true, activeTransport: kind }
      }
      if (res.reason === 'PEER_OFFLINE' && kind === 'stateless_relay') {
        this.lastActiveTransportByPeer.set(peerEndpointId, 'offline_queued')
        return { delivered: false, activeTransport: 'offline_queued', reason: 'PEER_OFFLINE' }
      }
    }

    this.lastActiveTransportByPeer.set(peerEndpointId, 'offline_queued')
    return { delivered: false, activeTransport: 'offline_queued', reason: 'PEER_OFFLINE' }
  }

  async close(): Promise<void> {
    for (const ch of Object.values(this.channels)) {
      await ch?.close?.()
    }
  }
}
