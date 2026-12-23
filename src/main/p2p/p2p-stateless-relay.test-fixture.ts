import { WebSocketServer, type WebSocket } from 'ws'
import {
  buildRelayAuthSigningPayload,
  decodeBase64Key,
  encodeBase64,
  verifyEd25519
} from '../../shared/p2p/p2p-crypto'
import { deriveRouteId } from '../../shared/p2p/p2p-endpoint'
import { MAX_RELAY_FILE_BYTES } from '../../shared/p2p/p2p-wire'
import {
  decodeRelayFrame,
  encodeRelayControlFrame,
  encodeRelayDataFrame,
  rawWsDataToBuffer
} from './p2p-relay-wire'

/**
 * In-process relay that, like knotport-relay, registers sessions under key-bound v2 routes only.
 * Set KNOTPORT_TEST_RELAY_URL to run the same tests against a real knotport-relay.
 */
export function startStatelessRelay(): { relayUrl: string; close: () => Promise<void> } {
  const external = process.env.KNOTPORT_TEST_RELAY_URL
  if (external) {
    return { relayUrl: external, close: async () => {} }
  }
  const routes = new Map<string, WebSocket>()
  const watchers = new Map<string, Set<WebSocket>>()
  const notifyWatchers = (routeHex: string, online: boolean): void => {
    const set = watchers.get(routeHex)
    if (!set) {
      return
    }
    const frame = encodeRelayControlFrame({ type: 'peer_status', to_route_id: routeHex, online })
    for (const sock of set) {
      if (sock.readyState === sock.OPEN) {
        sock.send(frame)
      }
    }
  }
  const wss = new WebSocketServer({ port: 0 })
  const addr = wss.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  const relayUrl = `ws://127.0.0.1:${port}/v1/p2p`

  wss.on('connection', (socket) => {
    const nonceBytes = new Uint8Array(32).fill(9)
    let boundRouteId: string | null = null
    socket.send(encodeRelayControlFrame({ type: 'challenge', nonce: encodeBase64(nonceBytes) }))
    socket.on('message', (raw) => {
      const frame = decodeRelayFrame(rawWsDataToBuffer(raw))
      if (!frame) {
        return
      }
      if (frame.type === 'control') {
        const msg = frame.message
        if (msg.type === 'auth') {
          const ep = String(msg.endpoint_id)
          const pub = decodeBase64Key(String(msg.identity_ed25519_pub), 'Relay auth pub')
          const sig = new Uint8Array(Buffer.from(String(msg.signature), 'base64'))
          if (!verifyEd25519(pub, buildRelayAuthSigningPayload(nonceBytes, ep), sig)) {
            socket.send(encodeRelayControlFrame({ type: 'auth_failed', reason: 'Bad sig' }))
            return
          }
          boundRouteId = deriveRouteId(ep, pub)
          routes.set(boundRouteId, socket)
          socket.send(
            encodeRelayControlFrame({
              type: 'auth_ok',
              route_id: boundRouteId,
              max_file_transfer_bytes: MAX_RELAY_FILE_BYTES
            })
          )
          notifyWatchers(boundRouteId, true)
          return
        }
        if (msg.type === 'check_peer' && typeof msg.to_route_id === 'string') {
          const set = watchers.get(msg.to_route_id) ?? new Set<WebSocket>()
          set.add(socket)
          watchers.set(msg.to_route_id, set)
          socket.send(
            encodeRelayControlFrame({
              type: 'peer_status',
              to_route_id: msg.to_route_id,
              online: routes.has(msg.to_route_id)
            })
          )
          return
        }
        if (msg.type === 'ping') {
          socket.send(encodeRelayControlFrame({ type: 'pong' }))
        }
        return
      }
      if (!boundRouteId) {
        return
      }
      const dst = routes.get(frame.toRouteIdHex)
      if (!dst) {
        socket.send(
          encodeRelayControlFrame({ type: 'peer_offline', to_route_id: frame.toRouteIdHex })
        )
        return
      }
      dst.send(
        encodeRelayDataFrame(
          'message',
          Buffer.from(frame.toRouteIdHex, 'hex'),
          Buffer.from(boundRouteId, 'hex'),
          frame.payload
        )
      )
    })
    socket.on('close', () => {
      for (const set of watchers.values()) {
        set.delete(socket)
      }
      if (boundRouteId && routes.get(boundRouteId) === socket) {
        routes.delete(boundRouteId)
        notifyWatchers(boundRouteId, false)
      }
    })
  })

  return {
    relayUrl,
    close: () => new Promise<void>((resolve) => wss.close(() => resolve()))
  }
}
