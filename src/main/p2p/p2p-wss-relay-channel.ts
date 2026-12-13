import WebSocket from 'ws'
import {
  deriveRouteId,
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
  private readonly routeToEndpoint = new Map<string, P2pEndpointId>()
  private readonly peerOnlineByRoute = new Map<string, boolean>()
  private readonly pendingPeerChecks = new Map<string, ((online: boolean) => void)[]>()

  constructor(options: WssRelayClientOptions) {
    this.options = options
    this.localRouteIdBytes = deriveRouteIdBytes(options.localEndpointId)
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
    const frame = decodeRelayFrame(rawWsDataToBuffer(data))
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
        for (const routeHex of this.routeToEndpoint.keys()) {
          ws.send(encodeRelayControlFrame({ type: 'check_peer', to_route_id: routeHex }))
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
      this.updatePresence(deriveRouteId(env.senderEndpointId), true, env.senderEndpointId)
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
    for (const waiters of this.pendingPeerChecks.values()) {
      for (const fn of waiters) {
        fn(false)
      }
    }
    this.pendingPeerChecks.clear()
    if (wasAuth) {
      for (const [routeHex, ep] of this.routeToEndpoint) {
        this.updatePresence(routeHex, false, ep)
      }
    }
    if (!this.closed && this.options.autoReconnect) {
      this.scheduleReconnect()
    }
  }

  private updatePresence(routeHex: string, online: boolean, ep?: P2pEndpointId): void {
    if (ep) {
      this.routeToEndpoint.set(routeHex, ep)
    }
    const prev = this.peerOnlineByRoute.get(routeHex)
    this.peerOnlineByRoute.set(routeHex, online)
    const target = ep ?? this.routeToEndpoint.get(routeHex)
    if (target && prev !== online) {
      this.peerStatusHandler?.(target, online)
    }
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
      this.updatePresence(msg.to_route_id, online)
      const waiters = this.pendingPeerChecks.get(msg.to_route_id)
      this.pendingPeerChecks.delete(msg.to_route_id)
      waiters?.forEach((fn) => fn(online))
      const ep = this.routeToEndpoint.get(msg.to_route_id)
      if (online && ep) {
        this.peerOnlineHandler?.(ep)
      }
      return
    }
    if (msg.type === 'peer_offline' && typeof msg.to_route_id === 'string') {
      this.updatePresence(msg.to_route_id, false)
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
        this.updatePresence(entry.targetRouteHex, true)
      }
    }
  }

  private isConnected(): boolean {
    return this.authenticated && this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  isPeerReachable(peerEndpointId: P2pEndpointId): boolean {
    return this.isConnected() && this.peerOnlineByRoute.get(deriveRouteId(peerEndpointId)) !== false
  }

  async checkPeerOnline(peerEndpointId: P2pEndpointId): Promise<boolean | null> {
    const canonical = parseP2pEndpointId(peerEndpointId).canonical
    const routeHex = deriveRouteId(canonical)
    this.routeToEndpoint.set(routeHex, canonical)
    if (!this.isConnected() || !this.ws) {
      return false
    }
    const ws = this.ws
    return await new Promise<boolean | null>((resolve) => {
      let done = false
      const finish = (v: boolean | null): void => {
        if (!done) {
          done = true
          clearTimeout(timer)
          resolve(v)
        }
      }
      const onResult = (online: boolean): void => finish(online)
      const timer = setTimeout(() => {
        const rest = this.pendingPeerChecks.get(routeHex)?.filter((fn) => fn !== onResult)
        if (rest && rest.length > 0) {
          this.pendingPeerChecks.set(routeHex, rest)
        } else {
          this.pendingPeerChecks.delete(routeHex)
        }
        finish(this.peerOnlineByRoute.get(routeHex) ?? null)
      }, PEER_CHECK_TIMEOUT_MS)
      timer.unref?.()
      const list = this.pendingPeerChecks.get(routeHex) ?? []
      list.push(onResult)
      this.pendingPeerChecks.set(routeHex, list)
      ws.send(encodeRelayControlFrame({ type: 'check_peer', to_route_id: routeHex }))
    })
  }

  async sendEnvelope(
    peerEndpointId: P2pEndpointId,
    envelope: P2pEncryptedEnvelope
  ): Promise<PendingSendResult> {
    const canonical = parseP2pEndpointId(peerEndpointId).canonical
    const dstRouteBytes = deriveRouteIdBytes(canonical)
    const dstRouteHex = Buffer.from(dstRouteBytes).toString('hex')
    this.routeToEndpoint.set(dstRouteHex, canonical)
    if (!this.isConnected() || !this.ws) {
      return { delivered: false, reason: 'UNREACHABLE' }
    }
    const ws = this.ws
    const dataFrame = encodeRelayDataFrame(
      'message',
      dstRouteBytes,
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
