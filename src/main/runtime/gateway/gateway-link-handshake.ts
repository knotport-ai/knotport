import WebSocket from 'ws'
import {
  GATEWAY_LINK_HELLO_TIMEOUT_MS,
  GATEWAY_LINK_ORIGIN_PATH,
  GatewayLinkControlSchema,
  type GatewayLinkControl,
  type GatewayLinkFailureReason,
  type GatewayLinkHello
} from '../../../shared/gateway/gateway-link-v1'
import {
  GatewayNetworkRefusal,
  gatewayLinkRefusalMessage,
  gatewayLinkRefusalReason
} from './gateway-network-error'
import { gatewayLinkBuffer } from './gateway-link-upgrade'
type Ready = { socket: WebSocket; control: Extract<GatewayLinkControl, { type: 'ready' }> }
export function gatewayLinkHandshake(
  url: string,
  hello: GatewayLinkHello,
  maxPayload: number
): Promise<Ready> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${url}${GATEWAY_LINK_ORIGIN_PATH}`, {
      maxPayload: maxPayload + 5,
      handshakeTimeout: GATEWAY_LINK_HELLO_TIMEOUT_MS
    })
    const fail = (message: string, reason: GatewayLinkFailureReason = 'unreachable'): void => {
      clearTimeout(timer)
      socket.terminate()
      reject(new GatewayNetworkRefusal('gateway_unavailable', message, { reason }))
    }
    const timer = setTimeout(
      () => fail('The cloud gateway did not answer in time.'),
      GATEWAY_LINK_HELLO_TIMEOUT_MS
    )
    timer.unref()
    socket.once('error', () => fail('The cloud gateway could not be reached.'))
    socket.once('close', () => fail('The cloud gateway closed the connection.'))
    socket.once('open', () => socket.send(JSON.stringify(hello)))
    socket.once('message', (data, binary) => {
      let control
      try {
        control = GatewayLinkControlSchema.safeParse(
          binary ? null : JSON.parse(gatewayLinkBuffer(data).toString('utf8'))
        )
      } catch {
        control = undefined
      }
      if (control?.success && control.data.type === 'ready') {
        clearTimeout(timer)
        socket.removeAllListeners('error')
        socket.removeAllListeners('close')
        resolve({ socket, control: control.data })
      } else if (control?.success && control.data.type === 'refused') {
        fail(
          gatewayLinkRefusalMessage(control.data.reason),
          gatewayLinkRefusalReason(control.data.reason)
        )
      } else {
        fail('The cloud gateway sent an unexpected answer.')
      }
    })
  })
}
