import WebSocket from 'ws'
import { decodeBase64Key } from '../../shared/p2p/p2p-crypto'
import {
  deriveRouteIdBytes,
  parseP2pEndpointId,
  type P2pEndpointId
} from '../../shared/p2p/p2p-endpoint'
import type { P2pActiveTransport, P2pEncryptedEnvelope } from '../../shared/p2p/p2p-wire'
import {
  decodeRelayFrame,
  encodeRelayAuthFrame,
  encodeRelayControlFrame,
  encodeRelayDataFrame,
  rawWsDataToBuffer,
  settlePendingSend,
  tryParseRelayEnvelope,
  type PendingSendEntry,
  type PendingSendResult,
  type WssRelayClientOptions
} from './p2p-relay-wire'
import { P2pRelayPeerRoutes } from './p2p-relay-peer-routes'
import { P2pTransportError, type P2pTransportChannel } from './p2p-transport-mux'

export {
  decodeRelayFrame,
  encodeRelayControlFrame,
  encodeRelayDataFrame,
  type WssRelayClientOptions
} from './p2p-relay-wire'

const SEND_ACK_TIMEOUT_MS = 5_000
const PEER_CHECK_TIMEOUT_MS = 1_500

export class WssStatelessRelayChannel implements P2pTransportChannel {
  readonly kind = 'stateless_relay' as const
  private ws: WebSocket | null = null
  private authenticated = false
  private closed = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private readonly options: WssRelayClientOptions
  private readonly localRouteIdBytes: Uint8Array
  private envelopeHandler?: (env: P2pEncryptedEnvelope, t: P2pActiveTransport) => void
  private peerOnlineHandler?: (peerId: P2pEndpointId) => void
  private peerStatusHandler?: (peerId: P2pEndpointId, online: boolean) => void
  private connectedHandler?: () => void
  private readonly pendingSends: PendingSendEntry[] = []
  private readonly routes: P2pRelayPeerRoutes

  constructor(options: WssRelayClientOptions) {
    this.options = options
    this.localRouteIdBytes = deriveRouteIdBytes(
      options.localEndpointId,
      decodeBase64Key(options.identityEd25519PubBase64, 'Local Ed25519 key')
    )
    this.routes = new P2pRelayPeerRoutes(options.peerKeys, (peerId, online) =>
      this.peerStatusHandler?.(peerId, online)
    )
  }

  onConnected(handler: () => void): void {
    this.connectedHandler = handler
  }

  async connect(): Promise<void> {
    if (this.closed) {
      return
    }
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.options.relayUrl)
      this.ws = ws
      let settled = false
      const settle = (err?: Error): void => {
        if (settled) {
          return
        }
        settled = true
        if (err) {
          reject(err)
        } else {
          resolve()
        }
      }
      ws.on('error', settle)
      ws.on('message', (data) => this.handleSocketMessage(ws, data, settle))
      ws.on('close', () => this.handleSocketClose(settle))
    })
  }

  private handleSocketMessage(
    ws: WebSocket,
    data: WebSocket.RawData,
    settle: (err?: Error) => void
  ): void {
    // Frames can still arrive while the socket finishes closing.
    const frame = this.closed ? null : decodeRelayFrame(rawWsDataToBuffer(data))
    if (!frame) {
      return
    }
    if (frame.type === 'control') {
      const msg = frame.message
      if (msg.type === 'challenge' && typeof msg.nonce === 'string') {
        ws.send(encodeRelayAuthFrame(msg.nonce, this.options))
        return
      }
      if (msg.type === 'auth_ok') {
        this.authenticated = true
        settle()
        if (msg.route_id !== Buffer.from(this.localRouteIdBytes).toString('hex')) {
          // Peers derive our route the same way, so they would see us as offline.
          console.warn('[p2p-relay] The relay registered this device under an unexpected route')
        }
        for (const peerId of this.routes.watched) {
          void this.watchPeer(peerId)
        }
        this.connectedHandler?.()
        return
      }
      if (msg.type === 'auth_failed') {
        settle(new P2pTransportError('RELAY_AUTH_FAILED', String(msg.reason ?? 'Auth failed')))
        return
      }
      this.handleControlMessage(msg)
      return
    }
    const env = tryParseRelayEnvelope(frame.payload)
    if (env) {
      // The relay stamps the sender's authenticated route; the envelope's sender is only a claim.
      if (this.routes.known(env.senderEndpointId) === frame.fromRouteIdHex) {
        this.routes.track(frame.fromRouteIdHex, env.senderEndpointId)
        this.routes.setOnline(frame.fromRouteIdHex, true)
      }
      this.envelopeHandler?.(env, 'stateless_relay')
    }
  }

  private handleSocketClose(settle: (err?: Error) => void): void {
    const wasAuth = this.authenticated
    this.authenticated = false
    settle(new P2pTransportError('RELAY_DISCONNECTED', 'Relay socket closed'))
    while (this.pendingSends.length > 0) {
      settlePendingSend(this.pendingSends.shift(), { delivered: false, reason: 'UNREACHABLE' })
    }
    this.routes.settleAllChecks(false)
    if (wasAuth) {
      this.routes.setAllOffline()
    }
    if (!this.closed && this.options.autoReconnect) {
      this.scheduleReconnect()
    }
  }

  /** Subscribes to a peer's presence; the relay replies with its current status. */
  private async watchPeer(peerId: P2pEndpointId): Promise<string | null> {
    const routeHex = await this.routes.resolve(peerId)
    if (!routeHex || !this.isConnected()) {
      return null
    }
    this.routes.track(routeHex, peerId)
    this.ws?.send(encodeRelayControlFrame({ type: 'check_peer', to_route_id: routeHex }))
    return routeHex
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) {
      return
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.closed) {
        void this.connect().catch(() => {
          if (!this.closed && this.options.autoReconnect) {
            this.scheduleReconnect()
          }
        })
      }
    }, this.options.reconnectDelayMs ?? 3_000)
    this.reconnectTimer.unref?.()
  }

  private handleControlMessage(msg: Record<string, unknown>): void {
    if (msg.type === 'peer_status' && typeof msg.to_route_id === 'string') {
      const online = msg.online === true
      this.routes.setOnline(msg.to_route_id, online)
      this.routes.settleChecks(msg.to_route_id, online)
      const ep = this.routes.endpointOf(msg.to_route_id)
      if (online && ep) {
        this.peerOnlineHandler?.(ep)
      }
      return
    }
    if (msg.type === 'peer_offline' && typeof msg.to_route_id === 'string') {
      this.routes.setOnline(msg.to_route_id, false)
      settlePendingSend(
        this.pendingSends.find((e) => !e.settled && e.targetRouteHex === msg.to_route_id),
        { delivered: false, reason: 'PEER_OFFLINE' }
      )
      return
    }
    if (
      msg.type === 'rate_limited' ||
      msg.type === 'peer_backpressure' ||
      msg.type === 'relay_size_limit_exceeded'
    ) {
      settlePendingSend(
        this.pendingSends.find((e) => !e.settled),
        { delivered: false, reason: 'UNREACHABLE' }
      )
      return
    }
    if (msg.type === 'pong') {
      const entry = this.pendingSends.shift()
      if (entry && settlePendingSend(entry, { delivered: true })) {
        this.routes.setOnline(entry.targetRouteHex, true)
      }
    }
  }

  private isConnected(): boolean {
    return this.authenticated && this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  isPeerReachable(peerEndpointId: P2pEndpointId): boolean {
    if (!this.isConnected()) {
      return false
    }
    const routeHex = this.routes.known(peerEndpointId)
    return routeHex !== null && this.routes.isOnline(routeHex) !== false
  }

  async checkPeerOnline(peerEndpointId: P2pEndpointId): Promise<boolean | null> {
    const canonical = parseP2pEndpointId(peerEndpointId).canonical
    this.routes.watched.add(canonical)
    if (!this.isConnected()) {
      return false
    }
    const routeHex = await this.watchPeer(canonical)
    if (!routeHex) {
      return false
    }
    return await this.routes.waitForStatus(routeHex, PEER_CHECK_TIMEOUT_MS)
  }

  async sendEnvelope(
    peerEndpointId: P2pEndpointId,
    envelope: P2pEncryptedEnvelope
  ): Promise<PendingSendResult> {
    const canonical = parseP2pEndpointId(peerEndpointId).canonical
    const route = this.routes.resolve(canonical)
    const dstRouteHex = typeof route === 'string' ? route : await route
    if (!dstRouteHex || !this.isConnected() || !this.ws) {
      return { delivered: false, reason: 'UNREACHABLE' }
    }
    this.routes.track(dstRouteHex, canonical)
    const ws = this.ws
    const dataFrame = encodeRelayDataFrame(
      'message',
      Buffer.from(dstRouteHex, 'hex'),
      this.localRouteIdBytes,
      Buffer.from(JSON.stringify(envelope), 'utf8')
    )
    return await new Promise((resolve) => {
      const entry: PendingSendEntry = {
        targetRouteHex: dstRouteHex,
        settled: false,
        timer: setTimeout(() => {
          if (settlePendingSend(entry, { delivered: false, reason: 'UNREACHABLE' })) {
            const idx = this.pendingSends.indexOf(entry)
            if (idx !== -1) {
              this.pendingSends.splice(idx, 1)
            }
          }
        }, SEND_ACK_TIMEOUT_MS),
        resolve
      }
      entry.timer.unref?.()
      this.pendingSends.push(entry)
      ws.send(dataFrame)
      ws.send(encodeRelayControlFrame({ type: 'ping' }))
    })
  }

  onEnvelope(handler: (env: P2pEncryptedEnvelope, t: P2pActiveTransport) => void): void {
    this.envelopeHandler = handler
  }

  onPeerOnline(handler: (peerId: P2pEndpointId) => void): void {
    this.peerOnlineHandler = handler
  }

  onPeerStatus(handler: (peerId: P2pEndpointId, online: boolean) => void): void {
    this.peerStatusHandler = handler
  }

  close(): void {
    this.closed = true
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.authenticated = false
    this.ws?.close()
    this.ws = null
  }
}
