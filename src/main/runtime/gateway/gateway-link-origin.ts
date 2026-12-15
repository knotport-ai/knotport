// Computer side of the gateway link: one outbound connection to the cloud gateway. Each phone that
// arrives over it is given an ordinary loopback connection to this computer's own listener, so
// pairing, device keys and end-to-end encryption work exactly as they do on the local network.
import { randomBytes, randomUUID } from 'node:crypto'
import WebSocket, { type RawData } from 'ws'
import {
  GATEWAY_LINK_HELLO_TIMEOUT_MS,
  GATEWAY_LINK_KEEPALIVE_MS,
  GATEWAY_LINK_MAX_BUFFERED_BYTES,
  GATEWAY_LINK_MAX_STREAMS,
  GATEWAY_LINK_ORIGIN_PATH,
  GATEWAY_LINK_PHONE_OFFER_TIMEOUT_MS,
  GATEWAY_LINK_SCHEMA_VERSION,
  GATEWAY_LINK_TUNNEL_PATH,
  GatewayLinkControlSchema,
  decodeGatewayLinkFrame,
  decodeGatewayLinkOffer,
  encodeGatewayLinkFrame,
  type GatewayLinkControl,
  type GatewayLinkHello,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import { GatewayNetworkRefusal } from './gateway-network-error'
import type { GatewayLinkOriginEntry, GatewayLinkStore } from './gateway-link-store'
import { gatewayLinkLocalHeaders } from './gateway-link-upgrade'

type Options = {
  store: GatewayLinkStore
  descriptor: () => Promise<{ gatewayId: string; displayLabel: string }>
  /** This computer's own listener, such as ws://127.0.0.1:7768; null while it is not listening. */
  localEndpoint: () => string | null
  maxPayload: number
  now: () => number
  changed: () => void
}

type Stream = { local: WebSocket; pending: { data: Buffer; text: boolean }[] | null }

const RETRY_MIN_MS = 1_000
const RETRY_MAX_MS = 30_000
const toBuffer = (data: RawData): Buffer =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)

const invalid = (message: string): GatewayNetworkRefusal =>
  new GatewayNetworkRefusal('gateway_invalid_request', message)

export class GatewayLinkOrigin {
  private entry: GatewayLinkOriginEntry | null = null
  private socket: WebSocket | null = null
  private connected = false
  private alive = false
  private lastError: string | undefined
  private retryMs = RETRY_MIN_MS
  private retry: ReturnType<typeof setTimeout> | undefined
  private readonly keepalive: ReturnType<typeof setInterval>
  private readonly streams = new Map<number, Stream>()
  private closed = false
  /** Internet access needs a gateway address from the owner; without one nothing is dialed. */
  private publicAccess = false
  private publicUrl: string | null = null
  private enrolling: Promise<void> | undefined
  private nextAsk = 1
  private readonly asks = new Map<number, (code: string | null) => void>()

  constructor(private readonly options: Options) {
    this.keepalive = setInterval(() => this.probe(), GATEWAY_LINK_KEEPALIVE_MS)
    this.keepalive.unref()
  }

  async start(): Promise<void> {
    const state = await this.options.store.read()
    this.entry = state.origin
    this.publicUrl = state.publicUrl ?? null
    this.publicAccess = state.publicAccess === true && this.publicUrl !== null
    if (this.entry?.open && !this.publicAccess) {
      // Enrolled by an early build at an address the owner never chose.
      await this.options.store.update((current) => ({ ...current, origin: null }))
      this.entry = null
    }
    if (this.entry) {
      this.dial()
    } else if (this.publicAccess) {
      this.enrollPublicSoon(0)
    }
  }

  /** Opens the internet route for the pairing code about to be shown; quick to give up offline. */
  async ensureRoute(timeoutMs: number): Promise<void> {
    if (this.entry || !this.publicAccess || this.closed) {
      return
    }
    this.enrolling ??= this.enrollPublic().finally(() => {
      this.enrolling = undefined
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      this.enrolling.catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      })
    ])
    clearTimeout(timer)
  }

  /** The owner's switch: reach this computer from the internet through the gateway at `url`. */
  async setPublic(enabled: boolean, url?: string): Promise<GatewayLinkStatus> {
    const before = { publicAccess: this.publicAccess, publicUrl: this.publicUrl }
    const next = { publicAccess: enabled, publicUrl: url ?? this.publicUrl }
    if (enabled && next.publicUrl === null) {
      throw invalid('Internet access needs the address of a gateway. Enter one, or link your own.')
    }
    await this.savePublic(next)
    clearTimeout(this.retry)
    const moved = next.publicUrl !== before.publicUrl
    if (this.entry?.open && (!enabled || moved)) {
      await this.leave()
      clearTimeout(this.retry)
    }
    if (enabled && !this.entry) {
      try {
        await this.enrollPublic()
      } catch (error) {
        // A switch that could not be turned on goes back to what it was, with the reason shown once.
        await this.savePublic(before)
        if (before.publicAccess) {
          this.enrollPublicSoon(0)
        }
        throw error
      }
    } else if (this.entry && !this.socket) {
      this.dial()
    }
    this.options.changed()
    return this.status()
  }

  private async savePublic(next: {
    publicAccess: boolean
    publicUrl: string | null
  }): Promise<void> {
    await this.options.store.update((state) => ({
      ...state,
      publicAccess: next.publicAccess,
      publicUrl: next.publicUrl ?? undefined
    }))
    this.publicAccess = next.publicAccess
    this.publicUrl = next.publicUrl
  }

  private async enrollPublic(): Promise<void> {
    const url = this.publicUrl
    if (!url) {
      return
    }
    const { gatewayId, displayLabel } = await this.options.descriptor()
    const linkId = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    const ready = await this.handshake(url, {
      type: 'open',
      schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
      linkId,
      secret,
      gatewayId,
      displayLabel
    })
    if (this.entry || !this.publicAccess || this.publicUrl !== url || this.closed) {
      ready.socket.terminate()
      return
    }
    const entry: GatewayLinkOriginEntry = {
      linkId,
      url,
      secret,
      relayGatewayId: ready.control.relayGatewayId,
      relayLabel: ready.control.relayLabel,
      tunnelToken: ready.control.tunnelToken,
      linkedAt: this.options.now(),
      open: true
    }
    await this.options.store.update((state) => ({ ...state, origin: entry }))
    this.entry = entry
    this.adopt(ready.socket)
  }

  /** Keeps trying in the background: the switch stays on through a relay that is briefly away. */
  private enrollPublicSoon(delayMs: number): void {
    clearTimeout(this.retry)
    this.retry = setTimeout(() => {
      if (this.closed || this.entry || !this.publicAccess) {
        return
      }
      void this.enrollPublic().catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : 'The link failed.'
        this.options.changed()
        this.enrollPublicSoon(RETRY_MAX_MS)
      })
    }, delayMs)
    this.retry.unref()
  }

  close(): void {
    this.closed = true
    clearInterval(this.keepalive)
    clearTimeout(this.retry)
    this.drop()
  }

  /** The address a phone uses to reach this computer through the cloud gateway, once linked. */
  tunnelEndpoint(): string | undefined {
    const entry = this.entry
    return entry?.tunnelToken
      ? `${entry.url}${GATEWAY_LINK_TUNNEL_PATH}${entry.tunnelToken}`
      : undefined
  }

  status(): GatewayLinkStatus {
    const entry = this.entry
    return {
      role: 'origin',
      link: entry && {
        linkId: entry.linkId,
        url: entry.url,
        relayGatewayId: entry.relayGatewayId,
        relayLabel: entry.relayLabel,
        linkedAt: entry.linkedAt,
        connected: this.connected,
        phones: this.streams.size,
        ...(this.lastError && !this.connected ? { lastError: this.lastError } : {}),
        ...(entry.open ? { open: true } : {})
      },
      publicAccess: this.publicAccess,
      publicUrl: this.publicUrl
    }
  }

  /** Redeems a code from the cloud gateway. Replaces any earlier link. */
  async join(code: string): Promise<GatewayLinkStatus> {
    const offer = decodeGatewayLinkOffer(code)
    if (!offer) {
      throw invalid(
        'That is not a gateway link code. Copy the whole code the cloud gateway printed.'
      )
    }
    if (offer.expiresAt <= this.options.now()) {
      throw invalid('That code has expired. Ask the cloud gateway for a new one.')
    }
    const { gatewayId, displayLabel } = await this.options.descriptor()
    if (offer.gatewayId === gatewayId) {
      throw invalid('A gateway cannot be linked to itself.')
    }
    const linkId = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    const ready = await this.handshake(offer.url, {
      type: 'enroll',
      schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
      ticket: offer.ticket,
      linkId,
      secret,
      gatewayId,
      displayLabel
    })
    if (ready.control.relayGatewayId !== offer.gatewayId) {
      ready.socket.terminate()
      throw invalid('The cloud gateway that answered is not the one that issued this code.')
    }
    const entry: GatewayLinkOriginEntry = {
      linkId,
      url: offer.url,
      secret,
      relayGatewayId: ready.control.relayGatewayId,
      relayLabel: ready.control.relayLabel,
      tunnelToken: ready.control.tunnelToken,
      linkedAt: this.options.now()
    }
    await this.options.store.update((state) => ({ ...state, origin: entry }))
    clearTimeout(this.retry)
    this.drop()
    this.entry = entry
    this.adopt(ready.socket)
    return this.status()
  }

  async leave(): Promise<{ left: boolean }> {
    const had = this.entry !== null
    await this.options.store.update((state) => ({ ...state, origin: null }))
    this.entry = null
    clearTimeout(this.retry)
    this.drop()
    this.lastError = undefined
    this.options.changed()
    // Internet access outlives the owner's gateway: fall back to the address they entered.
    if (this.publicAccess) {
      this.enrollPublicSoon(0)
    }
    return { left: had }
  }

  private handshake(
    url: string,
    hello: GatewayLinkHello
  ): Promise<{ socket: WebSocket; control: Extract<GatewayLinkControl, { type: 'ready' }> }> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`${url}${GATEWAY_LINK_ORIGIN_PATH}`, {
        maxPayload: this.options.maxPayload + 5,
        handshakeTimeout: GATEWAY_LINK_HELLO_TIMEOUT_MS
      })
      const fail = (message: string): void => {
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
                  : 'The cloud gateway no longer recognizes this link. Link the two again.'
          )
        } else {
          fail('The cloud gateway sent an unexpected answer.')
        }
      })
    })
  }

  private dial(): void {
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

  private adopt(socket: WebSocket): void {
    this.socket = socket
    this.connected = true
    this.alive = true
    this.lastError = undefined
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

  private drop(): void {
    for (const finish of [...this.asks.values()]) {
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
