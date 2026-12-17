// One connection from this computer to one cloud gateway: dials, resumes, keeps alive, and gives each
// phone that arrives over it an ordinary loopback connection to this computer's own listener.
import WebSocket, { type RawData } from 'ws'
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
  type GatewayLinkFailureReason,
  type GatewayLinkHello
} from '../../../shared/gateway/gateway-link-v1'
import { GatewayNetworkRefusal, gatewayLinkRefusalReason } from './gateway-network-error'
import type { GatewayLinkOriginEntry } from './gateway-link-store'
import { gatewayLinkLocalHeaders } from './gateway-link-upgrade'

type Options = {
  /** This computer's own listener, such as ws://127.0.0.1:7768; null while it is not listening. */
  localEndpoint: () => string | null
  maxPayload: number
  changed: () => void
  /** The gateway answered with a new tunnel address or name. */
  renamed: (entry: GatewayLinkOriginEntry) => void
}

type Ready = { socket: WebSocket; control: Extract<GatewayLinkControl, { type: 'ready' }> }
type Stream = { local: WebSocket; pending: { data: Buffer; text: boolean }[] | null }
type Answer = Extract<GatewayLinkControl, { type: 'usage' }>

const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 30_000
const toBuffer = (data: RawData): Buffer =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)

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
          binary ? null : JSON.parse(toBuffer(data).toString('utf8'))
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
          control.data.reason === 'expired'
            ? 'That code has expired or was already used. Ask the cloud gateway for a new one.'
            : control.data.reason === 'closed'
              ? 'That gateway only takes computers with a link code. Use its link code instead.'
              : control.data.reason === 'full'
                ? 'That gateway is carrying as many computers as it can.'
                : 'The cloud gateway no longer recognizes this link. Link the two again.',
          gatewayLinkRefusalReason(control.data.reason)
        )
      } else {
        fail('The cloud gateway sent an unexpected answer.')
      }
    })
  })
}

export class GatewayLinkConnection {
  private socket: WebSocket | null = null
  private alive = false
  private closed = false
  private carrying = true
  private released = false
  private error: string | undefined
  private retryMs = RETRY_MIN_MS
  private retry: ReturnType<typeof setTimeout> | undefined
  private readonly keepalive: ReturnType<typeof setInterval>
  private readonly streams = new Map<number, Stream>()
  private nextAsk = 1
  private readonly asks = new Map<number, (answer: Answer | null) => void>()

  constructor(
    public entry: GatewayLinkOriginEntry,
    private readonly options: Options
  ) {
    this.keepalive = setInterval(() => this.probe(), GATEWAY_LINK_KEEPALIVE_MS)
    this.keepalive.unref()
  }

  get connected(): boolean {
    return this.socket !== null
  }

  get phones(): number {
    return this.streams.size
  }

  get lastError(): string | undefined {
    return this.socket ? undefined : this.error
  }

  /** Takes over a connection that has just enrolled, or dials with the stored secret. */
  start(socket?: WebSocket): void {
    if (socket) {
      this.adopt(socket)
    } else {
      this.dial()
    }
  }

  close(): void {
    this.closed = true
    clearInterval(this.keepalive)
    clearTimeout(this.retry)
    this.drop()
  }

  /** Lets go of every phone and takes no more, while the connection itself stays up. */
  stopCarrying(): void {
    this.carrying = false
    for (const stream of this.streams.values()) {
      stream.local.terminate()
    }
  }

  release(carry: boolean): void {
    this.released = true
    if (!carry) {
      this.stopCarrying()
    }
    this.send({ type: 'release', carry })
  }

  claim(): void {
    this.released = false
    this.carrying = true
    this.send({ type: 'claim' })
  }

  send(message: GatewayLinkControl): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message))
    }
  }

  /** How many other devices rely on this gateway; null when it is away or too old to say. */
  async otherDevices(): Promise<{ computers: number; phones: number } | null> {
    const answer = await this.ask((id) => ({ type: 'usageAsked', id }))
    return answer?.type === 'usage'
      ? { computers: answer.computers, phones: answer.phones ?? 0 }
      : null
  }

  private ask(message: (id: number) => GatewayLinkControl): Promise<Answer | null> {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return Promise.resolve(null)
    }
    const id = this.nextAsk++
    return new Promise((resolve) => {
      const finish = (answer: Answer | null): void => {
        clearTimeout(timer)
        this.asks.delete(id)
        resolve(answer)
      }
      const timer = setTimeout(() => finish(null), GATEWAY_LINK_PHONE_OFFER_TIMEOUT_MS)
      this.asks.set(id, finish)
      this.send(message(id))
    })
  }

  private dial(): void {
    if (this.closed || this.socket) {
      return
    }
    const { url, linkId, secret } = this.entry
    void gatewayLinkHandshake(
      url,
      { type: 'resume', schemaVersion: GATEWAY_LINK_SCHEMA_VERSION, linkId, secret },
      this.options.maxPayload
    ).then(
      ({ socket, control }) => {
        if (this.closed || this.socket) {
          socket.terminate()
          return
        }
        const { tunnelToken, relayLabel } = control
        if (tunnelToken !== this.entry.tunnelToken || relayLabel !== this.entry.relayLabel) {
          this.entry = { ...this.entry, tunnelToken, relayLabel }
          this.options.renamed(this.entry)
        }
        this.adopt(socket)
      },
      (error: unknown) => {
        if (this.closed) {
          return
        }
        this.error = error instanceof Error ? error.message : 'The link failed.'
        this.options.changed()
        this.redial()
        this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS)
      }
    )
  }

  private redial(): void {
    clearTimeout(this.retry)
    this.retry = setTimeout(() => this.dial(), this.retryMs)
    this.retry.unref()
  }

  private adopt(socket: WebSocket): void {
    this.socket = socket
    this.alive = true
    this.error = undefined
    this.retryMs = RETRY_MIN_MS
    socket.on('error', () => {})
    socket.on('pong', () => {
      this.alive = true
    })
    socket.on('message', (data, binary) => this.fromRelay(socket, toBuffer(data), binary))
    socket.on('close', () => {
      if (this.socket !== socket) {
        return
      }
      this.drop()
      this.error = 'The connection to the cloud gateway was lost.'
      this.options.changed()
      if (!this.closed) {
        this.redial()
      }
    })
    this.send(this.released ? { type: 'release', carry: this.carrying } : { type: 'claim' })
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
    if (control.data.type === 'usage') {
      this.asks.get(control.data.id)?.(control.data)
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
    if (
      !endpoint ||
      !this.carrying ||
      this.streams.has(id) ||
      this.streams.size >= GATEWAY_LINK_MAX_STREAMS
    ) {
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
      socket.send(encodeGatewayLinkFrame(id, toBuffer(data), !binary), { binary: true })
    })
    local.on('close', () => {
      if (this.streams.get(id) === stream) {
        this.streams.delete(id)
        closeRemote()
        this.options.changed()
      }
    })
  }

  private drop(): void {
    for (const finish of this.asks.values()) {
      finish(null)
    }
    const socket = this.socket
    this.socket = null
    for (const stream of this.streams.values()) {
      stream.local.terminate()
    }
    this.streams.clear()
    // A clean close lets a last message out; a gateway that does not answer it is cut off soon after.
    socket?.close()
    if (socket) {
      setTimeout(() => socket.terminate(), 2_000).unref()
    }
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
