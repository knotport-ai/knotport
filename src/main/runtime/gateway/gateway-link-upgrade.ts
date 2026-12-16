// Where the WebSocket listener hands link connections to the gateway link, without importing it.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { RawData } from 'ws'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  GATEWAY_LINK_LOCAL_HEADER,
  GATEWAY_LINK_PATH
} from '../../../shared/gateway/gateway-link-v1'

type UpgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer) => void

let handler: UpgradeHandler | undefined
const localSecret = randomBytes(32).toString('base64url')

export function setGatewayLinkUpgradeHandler(next: UpgradeHandler | undefined): void {
  handler = next
}

/** True when the request was a link connection and has been taken over or refused. */
export function claimGatewayLinkUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer
): boolean {
  const path = (request.url ?? '').split('?')[0]
  if (path !== GATEWAY_LINK_PATH && !path.startsWith(`${GATEWAY_LINK_PATH}/`)) {
    return false
  }
  if (handler) {
    handler(request, socket, head)
  } else {
    refuseGatewayLinkUpgrade(socket, 404)
  }
  return true
}

export function refuseGatewayLinkUpgrade(socket: Duplex, status: 404 | 503): void {
  const reason = status === 404 ? 'Not Found' : 'Service Unavailable'
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** Sent by this process when it opens a loopback connection on behalf of a phone on the link. */
export function gatewayLinkLocalHeaders(): Record<string, string> {
  return { [GATEWAY_LINK_LOCAL_HEADER]: localSecret }
}

/** Only this process knows the value, so another local program cannot claim to be a linked phone. */
export function isGatewayLinkLocalConnection(request: IncomingMessage): boolean {
  const value = request.headers[GATEWAY_LINK_LOCAL_HEADER]
  if (typeof value !== 'string' || value.length !== localSecret.length) {
    return false
  }
  return timingSafeEqual(Buffer.from(value), Buffer.from(localSecret))
}

export const gatewayLinkBuffer = (data: RawData): Buffer =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)
