// Computer side of the gateway link: one outbound connection to the cloud gateway. Each phone that
// arrives over it is given an ordinary loopback connection to this computer's own listener, so
// pairing, device keys and end-to-end encryption work exactly as they do on the local network.
import WebSocket from 'ws'
import {
  GATEWAY_LINK_HELLO_TIMEOUT_MS,
  GATEWAY_LINK_KEEPALIVE_MS,
  GATEWAY_LINK_MAX_BUFFERED_BYTES,
  GATEWAY_LINK_MAX_STREAMS,
  GATEWAY_LINK_ORIGIN_PATH,
  GATEWAY_LINK_PHONE_OFFER_TIMEOUT_MS,
  GATEWAY_LINK_SCHEMA_VERSION,
  GatewayLinkControlSchema,
  decodeGatewayLinkFrame,
  encodeGatewayLinkFrame,
  type GatewayLinkControl,
  type GatewayLinkHello
} from '../../../shared/gateway/gateway-link-v1'
import type { GatewayLinkOriginEntry } from './gateway-link-store'
import type { GatewayLinkOptions } from './gateway-link-origin'
import { GatewayNetworkRefusal } from './gateway-network-error'
import { gatewayLinkLocalHeaders, gatewayLinkBuffer } from './gateway-link-upgrade'

type Stream = { local: WebSocket; pending: { data: Buffer; text: boolean }[] | null }

const RETRY_MIN_MS = 1_000
export const RETRY_MAX_MS = 30_000

export abstract class GatewayLinkConnection {
  protected entry: GatewayLinkOriginEntry | null = null
  private socket: WebSocket | null = null
  private readonly pending = new Set<WebSocket>()
  protected connected = false
  private alive = false
  protected lastError: string | undefined
  private retryMs = RETRY_MIN_MS
  protected retry: ReturnType<typeof setTimeout> | undefined
  private readonly keepalive: ReturnType<typeof setInterval>
  protected readonly streams = new Map<number, Stream>()
  protected closed = false
  private nextAsk = 1
  private readonly asks = new Map<number, (code: string | null) => void>()

  constructor(protected readonly options: GatewayLinkOptions) {
    this.keepalive = setInterval(() => this.probe(), GATEWAY_LINK_KEEPALIVE_MS)
    this.keepalive.unref()
  }

  close(): void {
    this.closed = true
    for (const socket of this.pending) {
      socket.terminate()
    }
    this.pending.clear()
    clearInterval(this.keepalive)
    clearTimeout(this.retry)
    this.drop()
  }

  protected handshake(
    url: string,
    hello: GatewayLinkHello
  ): Promise<{ socket: WebSocket; control: Extract<GatewayLinkControl, { type: 'ready' }> }> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(new GatewayNetworkRefusal('gateway_unavailable', 'The gateway has stopped.'))
        return
      }
      const socket = new WebSocket(`${url}${GATEWAY_LINK_ORIGIN_PATH}`, {
        maxPayload: this.options.maxPayload + 5,
        handshakeTimeout: GATEWAY_LINK_HELLO_TIMEOUT_MS
      })
      this.pending.add(socket)
      const fail = (message: string): void => {
        this.pending.delete(socket)
        clearTimeout(timer)
        socket.terminate()
        reject(new GatewayNetworkRefusal('gateway_unavailable', message))
      }
      const timer = setTimeout(
        () => fail('The cloud gateway did not answer in time.'),
        GATEWAY_LINK_HELLO_TIMEOUT_MS
      )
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
          socket.on('error', () => {})
          socket.removeAllListeners('close')
          socket.once('close', () => this.pending.delete(socket))
          resolve({ socket, control: control.data })
        } else if (control?.success && control.data.type === 'refused') {
          fail(
            control.data.reason === 'expired'
              ? 'That code has expired or was already used. Ask the cloud gateway for a new one.'
              : control.data.reason === 'closed' || control.data.reason === 'full'
                ? 'The public relay is not taking new computers right now.'
                : 'The cloud gateway no longer recognizes this link. Link the two again.'
          )
        } else {
          fail('The cloud gateway sent an unexpected answer.')
        }
      })
    })
  }

  protected dial(): void {
    const entry = this.entry
    if (!entry || this.closed || this.socket) {
      return
    }
    void this.handshake(entry.url, {
      type: 'resume',
      schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
      linkId: entry.linkId,
      secret: entry.secret
    }).then(
      async ({ socket, control }) => {
        if (this.entry !== entry || this.closed || this.socket) {
          socket.terminate()
          return
        }
        if (control.tunnelToken !== entry.tunnelToken || control.relayLabel !== entry.relayLabel) {
          const next = {
            ...entry,
            tunnelToken: control.tunnelToken,
            relayLabel: control.relayLabel
          }
          await this.options.store.update((state) => ({ ...state, origin: next })).catch(() => {})
          this.entry = next
        }
        this.adopt(socket)
      },
      (error: unknown) => {
        if (this.entry !== entry || this.closed) {
          return
        }
        this.lastError = error instanceof Error ? error.message : 'The link failed.'
        this.options.changed()
        this.retry = setTimeout(() => this.dial(), this.retryMs)
        this.retry.unref()
        this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS)
      }
    )
  }

  protected adopt(socket: WebSocket): void {
    this.pending.delete(socket)
    if (this.closed) {
      socket.terminate()
      return
    }
    this.socket = socket
    this.connected = true
    this.alive = true
    this.lastError = undefined
    this.retryMs = RETRY_MIN_MS
    socket.on('pong', () => {
      this.alive = true
    })
    socket.on('message', (data, binary) => this.fromRelay(socket, gatewayLinkBuffer(data), binary))
    socket.on('close', () => {
      if (this.socket !== socket) {
        return
      }
      this.drop()
      this.lastError = 'The connection to the cloud gateway was lost.'
      this.options.changed()
      if (this.entry && !this.closed) {
        this.retry = setTimeout(() => this.dial(), this.retryMs)
        this.retry.unref()
      }
    })
    this.options.changed()
  }

  private fromRelay(socket: WebSocket, data: Buffer, binary: boolean): void {
    if (binary) {
      const frame = decodeGatewayLinkFrame(data)
      const stream = frame && this.streams.get(frame.stream)
      if (!frame || !stream) {
        return
      }
      if (stream.pending) {
        stream.pending.push({ data: frame.data, text: frame.text })
      } else if (stream.local.bufferedAmount > GATEWAY_LINK_MAX_BUFFERED_BYTES) {
        stream.local.terminate()
      } else {
        stream.local.send(frame.text ? frame.data.toString('utf8') : frame.data, {
          binary: !frame.text
        })
      }
      return
    }
    let control
    try {
      control = GatewayLinkControlSchema.safeParse(JSON.parse(data.toString('utf8')))
    } catch {
      return
    }
    if (!control.success) {
      return
    }
    if (control.data.type === 'phoneOffered') {
      this.asks.get(control.data.id)?.(control.data.code)
    } else if (control.data.type === 'open') {
      this.open(socket, control.data.stream)
    } else if (control.data.type === 'close') {
      const stream = this.streams.get(control.data.stream)
      this.streams.delete(control.data.stream)
      stream?.local.terminate()
      this.options.changed()
    }
  }

  private open(socket: WebSocket, id: number): void {
    const endpoint = this.options.localEndpoint()
    const closeRemote = (): void => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify({ type: 'close', stream: id } satisfies GatewayLinkControl))
      }
    }
    if (!endpoint || this.streams.has(id) || this.streams.size >= GATEWAY_LINK_MAX_STREAMS) {
      closeRemote()
      return
    }
    const local = new WebSocket(endpoint, {
      headers: gatewayLinkLocalHeaders(),
      maxPayload: this.options.maxPayload
    })
    const stream: Stream = { local, pending: [] }
    this.streams.set(id, stream)
    this.options.changed()
    local.on('error', () => {})
    local.on('open', () => {
      for (const { data, text } of stream.pending ?? []) {
        local.send(text ? data.toString('utf8') : data, { binary: !text })
      }
      stream.pending = null
    })
    local.on('message', (data, binary) => {
      if (socket.readyState !== socket.OPEN) {
        return
      }
      if (socket.bufferedAmount > GATEWAY_LINK_MAX_BUFFERED_BYTES) {
        local.terminate()
        return
      }
      socket.send(encodeGatewayLinkFrame(id, gatewayLinkBuffer(data), !binary), { binary: true })
    })
    local.on('close', () => {
      if (this.streams.get(id) === stream) {
        this.streams.delete(id)
        closeRemote()
        this.options.changed()
      }
    })
  }

  /** A phone pairing code for the cloud gateway itself, or null when it cannot give one in time. */
  phoneOffer(): Promise<string | null> {
    const socket = this.socket
    const entry = this.entry
    if (!socket || !entry || !this.connected || socket.readyState !== socket.OPEN) {
      return Promise.resolve(null)
    }
    const id = this.nextAsk++
    return new Promise((resolve) => {
      const finish = (code: string | null): void => {
        clearTimeout(timer)
        this.asks.delete(id)
        resolve(code)
      }
      const timer = setTimeout(() => finish(null), GATEWAY_LINK_PHONE_OFFER_TIMEOUT_MS)
      this.asks.set(id, finish)
      socket.send(JSON.stringify({ type: 'phoneOffer', id, address: entry.url }))
    })
  }

  protected drop(): void {
    for (const finish of this.asks.values()) {
      finish(null)
    }
    const socket = this.socket
    this.socket = null
    this.connected = false
    for (const stream of this.streams.values()) {
      stream.local.terminate()
    }
    this.streams.clear()
    socket?.terminate()
  }

  private probe(): void {
    const socket = this.socket
    if (!socket) {
      return
    }
    if (!this.alive) {
      socket.terminate()
      return
    }
    this.alive = false
    socket.ping()
  }
}
