// Cloud gateway side of the gateway link: computers connect out to it, and phones that cannot reach
// a computer directly are joined to that computer's connection. Frames pass through unopened.
import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import {
  GATEWAY_LINK_HELLO_TIMEOUT_MS,
  GATEWAY_LINK_KEEPALIVE_MS,
  GATEWAY_LINK_MAX_BUFFERED_BYTES,
  GATEWAY_LINK_MAX_LINKS,
  GATEWAY_LINK_MAX_PUBLIC_LINKS,
  GATEWAY_LINK_MAX_STREAMS,
  GATEWAY_LINK_OFFER_LIFETIME_MS,
  GATEWAY_LINK_ORIGIN_PATH,
  GATEWAY_LINK_SCHEMA_VERSION,
  GATEWAY_LINK_TUNNEL_PATH,
  GatewayLinkControlSchema,
  GatewayLinkHelloSchema,
  decodeGatewayLinkFrame,
  encodeGatewayLinkFrame,
  encodeGatewayLinkOffer,
  gatewayLinkBaseUrl,
  type GatewayLinkControl,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import { GatewayNetworkRefusal } from './gateway-network-error'
import {
  gatewayLinkSecretMatches,
  hashGatewayLinkSecret,
  type GatewayLinkRelayEntry,
  type GatewayLinkStore
} from './gateway-link-store'
import { refuseGatewayLinkUpgrade } from './gateway-link-upgrade'

type Options = {
  store: GatewayLinkStore
  descriptor: () => Promise<{ gatewayId: string; displayLabel: string }>
  maxPayload: number
  now: () => number
  connectedPhones?: () => number
  /** Carry any computer that asks, without a code. Such computers get no rights on this gateway. */
  publicLinks?: boolean
}

type OriginSession = {
  socket: WebSocket
  entry: GatewayLinkRelayEntry
  phones: Map<number, WebSocket>
  nextStream: number
  alive: boolean
  carrying: boolean
}

const toBuffer = (data: RawData): Buffer =>
  Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)

export class GatewayLinkRelay {
  private readonly server: WebSocketServer
  private readonly tickets = new Map<string, number>()
  private readonly sessions = new Map<string, OriginSession>()
  private readonly keepalive: ReturnType<typeof setInterval>
  private closed = false

  constructor(private readonly options: Options) {
    // Link frames carry a five byte header on top of the largest frame a phone may send.
    this.server = new WebSocketServer({ noServer: true, maxPayload: options.maxPayload + 5 })
    this.keepalive = setInterval(() => this.probe(), GATEWAY_LINK_KEEPALIVE_MS)
    this.keepalive.unref()
  }

  close(): void {
    this.closed = true
    clearInterval(this.keepalive)
    for (const session of this.sessions.values()) {
      this.end(session)
    }
    this.server.close()
  }

  /** A short-lived code the computer's owner pastes there to link it to this gateway. */
  async offer(address: string): Promise<{ code: string; url: string; expiresAt: number }> {
    const url = gatewayLinkBaseUrl(address)
    if (!url) {
      throw new GatewayNetworkRefusal(
        'gateway_invalid_request',
        'Give the address phones and computers reach this gateway at, such as wss://gateway.example.com.'
      )
    }
    const state = await this.options.store.read()
    const activeLinks = state.relay.filter(
      (entry) => !entry.open && (!entry.released || this.sessions.has(entry.linkId))
    )
    if (activeLinks.length >= GATEWAY_LINK_MAX_LINKS) {
      throw new GatewayNetworkRefusal(
        'gateway_invalid_request',
        'This gateway already carries as many computers as it allows. Remove one first.'
      )
    }
    const now = this.options.now()
    for (const [ticket, expiresAt] of this.tickets) {
      if (expiresAt <= now) {
        this.tickets.delete(ticket)
      }
    }
    const ticket = randomBytes(32).toString('base64url')
    const expiresAt = now + GATEWAY_LINK_OFFER_LIFETIME_MS
    this.tickets.set(hashGatewayLinkSecret(ticket), expiresAt)
    const { gatewayId, displayLabel } = await this.options.descriptor()
    return {
      code: encodeGatewayLinkOffer({
        v: GATEWAY_LINK_SCHEMA_VERSION,
        url,
        ticket,
        gatewayId,
        label: displayLabel,
        expiresAt
      }),
      url,
      expiresAt
    }
  }

  async status(): Promise<GatewayLinkStatus> {
    const { relay } = await this.options.store.read()
    return {
      role: 'relay',
      // Computers on the public relay are strangers' as a rule; the owner's list leaves them out.
      links: relay
        .filter((entry) => !entry.open)
        .map(({ linkId, gatewayId, displayLabel, linkedAt }) => ({
          linkId,
          gatewayId,
          displayLabel,
          linkedAt,
          connected: this.sessions.has(linkId),
          phones: this.sessions.get(linkId)?.phones.size ?? 0
        }))
    }
  }

  /** Forgets one computer, or all of them, and drops its connection. */
  async remove(linkId: string | undefined): Promise<{ removed: number }> {
    const gone = new Set<string>()
    await this.options.store.update((state) => {
      for (const entry of state.relay) {
        if (linkId === undefined ? !entry.open : entry.linkId === linkId) {
          gone.add(entry.linkId)
        }
      }
      return { ...state, relay: state.relay.filter((entry) => !gone.has(entry.linkId)) }
    })
    for (const id of gone) {
      const session = this.sessions.get(id)
      if (session) {
        this.end(session)
      }
    }
    return { removed: gone.size }
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const path = (request.url ?? '').split('?')[0]
    if (this.closed) {
      refuseGatewayLinkUpgrade(socket, 503)
    } else if (path === GATEWAY_LINK_ORIGIN_PATH) {
      this.server.handleUpgrade(request, socket, head, (ws) => this.acceptOrigin(ws))
    } else if (path.startsWith(GATEWAY_LINK_TUNNEL_PATH)) {
      void this.acceptPhone(path.slice(GATEWAY_LINK_TUNNEL_PATH.length), request, socket, head)
    } else {
      refuseGatewayLinkUpgrade(socket, 404)
    }
  }

  private acceptOrigin(socket: WebSocket): void {
    const timer = setTimeout(() => socket.terminate(), GATEWAY_LINK_HELLO_TIMEOUT_MS)
    socket.on('error', () => {})
    socket.once('close', () => clearTimeout(timer))
    socket.once('message', (data, binary) => {
      clearTimeout(timer)
      void this.admitOrigin(socket, binary ? null : toBuffer(data).toString('utf8')).catch(() =>
        socket.terminate()
      )
    })
  }

  private async admitOrigin(socket: WebSocket, text: string | null): Promise<void> {
    const refuse = (reason: string): void => {
      this.control(socket, { type: 'refused', reason })
      socket.close()
    }
    let hello
    try {
      hello = GatewayLinkHelloSchema.safeParse(text === null ? null : JSON.parse(text))
    } catch {
      return refuse('invalid')
    }
    if (!hello.success) {
      return refuse('invalid')
    }
    let entry: GatewayLinkRelayEntry | undefined
    if (hello.data.type === 'enroll') {
      const { ticket, linkId, secret, gatewayId, displayLabel } = hello.data
      const key = hashGatewayLinkSecret(ticket)
      const expiresAt = this.tickets.get(key)
      this.tickets.delete(key)
      if (expiresAt === undefined || expiresAt <= this.options.now()) {
        return refuse('expired')
      }
      const fresh: GatewayLinkRelayEntry = {
        linkId,
        gatewayId,
        displayLabel,
        secretHash: hashGatewayLinkSecret(secret),
        tunnelToken: randomBytes(32).toString('base64url'),
        linkedAt: this.options.now()
      }
      // A computer that links again replaces its earlier link, so old tunnel addresses stop working.
      const state = await this.options.store.update((current) => ({
        ...current,
        relay: [...current.relay.filter((other) => other.gatewayId !== gatewayId), fresh]
      }))
      for (const session of [...this.sessions.values()]) {
        if (!state.relay.some((other) => other.linkId === session.entry.linkId)) {
          this.end(session)
        }
      }
      entry = fresh
    } else if (hello.data.type === 'open') {
      if (!this.options.publicLinks) {
        return refuse('closed')
      }
      const { linkId, secret, gatewayId, displayLabel } = hello.data
      const fresh: GatewayLinkRelayEntry = {
        linkId,
        gatewayId,
        displayLabel,
        secretHash: hashGatewayLinkSecret(secret),
        tunnelToken: randomBytes(32).toString('base64url'),
        linkedAt: this.options.now(),
        open: true
      }
      let full = false
      // Anyone may claim any gateway id here, so a public link never replaces another link.
      await this.options.store.update((current) => {
        const open = current.relay.filter((other) => other.open)
        if (open.length < GATEWAY_LINK_MAX_PUBLIC_LINKS) {
          return { ...current, relay: [...current.relay, fresh] }
        }
        // Full: the longest-linked computer that is away right now gives up its place.
        const idle = open
          .filter((other) => !this.sessions.has(other.linkId))
          .sort((a, b) => a.linkedAt - b.linkedAt)[0]
        full = idle === undefined
        return full
          ? current
          : { ...current, relay: [...current.relay.filter((other) => other !== idle), fresh] }
      })
      if (full) {
        return refuse('full')
      }
      entry = fresh
    } else {
      const { linkId, secret } = hello.data
      entry = (await this.options.store.read()).relay.find((other) => other.linkId === linkId)
      if (!entry || !gatewayLinkSecretMatches(secret, entry.secretHash)) {
        return refuse('unknown')
      }
      // Turning this off also turns away the computers that came in without a code before.
      if (entry.open && !this.options.publicLinks) {
        return refuse('closed')
      }
    }
    if (this.closed || socket.readyState !== socket.OPEN) {
      socket.terminate()
      return
    }
    const prior = this.sessions.get(entry.linkId)
    if (prior) {
      this.end(prior)
    }
    const session: OriginSession = {
      socket,
      entry,
      phones: new Map(),
      nextStream: 1,
      alive: true,
      carrying: !entry.released
    }
    this.sessions.set(entry.linkId, session)
    socket.on('pong', () => {
      session.alive = true
    })
    socket.on('message', (data, binary) => this.fromOrigin(session, toBuffer(data), binary))
    socket.on('close', () => this.end(session))
    const { gatewayId, displayLabel } = await this.options.descriptor()
    this.control(socket, {
      type: 'ready',
      tunnelToken: entry.tunnelToken,
      relayGatewayId: gatewayId,
      relayLabel: displayLabel
    })
  }

  private async acceptPhone(
    token: string,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer
  ): Promise<void> {
    // Compare digests so the lookup does not reveal how much of a guessed address matched.
    const digest = createHash('sha256').update(token).digest('hex')
    const { relay } = await this.options.store.read()
    const entry = relay.find(
      (other) => createHash('sha256').update(other.tunnelToken).digest('hex') === digest
    )
    const session = entry && this.sessions.get(entry.linkId)
    if (!entry) {
      return refuseGatewayLinkUpgrade(socket, 404)
    }
    if (!session?.carrying || session.phones.size >= GATEWAY_LINK_MAX_STREAMS) {
      return refuseGatewayLinkUpgrade(socket, 503)
    }
    this.server.handleUpgrade(request, socket, head, (phone) => {
      if (this.sessions.get(entry.linkId) !== session || !session.carrying) {
        phone.terminate()
        return
      }
      const stream = session.nextStream++
      session.phones.set(stream, phone)
      this.control(session.socket, { type: 'open', stream })
      phone.on('error', () => {})
      phone.on('message', (data, binary) => {
        if (session.socket.bufferedAmount > GATEWAY_LINK_MAX_BUFFERED_BYTES) {
          phone.terminate()
          return
        }
        session.socket.send(encodeGatewayLinkFrame(stream, toBuffer(data), !binary), {
          binary: true
        })
      })
      phone.on('close', () => {
        if (session.phones.get(stream) === phone) {
          session.phones.delete(stream)
          this.control(session.socket, { type: 'close', stream })
        }
      })
    })
  }

  private fromOrigin(session: OriginSession, data: Buffer, binary: boolean): void {
    if (!binary) {
      let message: unknown
      try {
        message = JSON.parse(data.toString('utf8'))
      } catch {
        return
      }
      const stream = (message as { type?: unknown; stream?: unknown } | null)?.stream
      if ((message as { type?: unknown } | null)?.type === 'close' && typeof stream === 'number') {
        const phone = session.phones.get(stream)
        session.phones.delete(stream)
        phone?.close()
        return
      }
      const control = GatewayLinkControlSchema.safeParse(message)
      if (control.success) {
        void this.answer(session, control.data).catch(() => {})
      }
      return
    }
    const frame = decodeGatewayLinkFrame(data)
    const phone = frame && session.phones.get(frame.stream)
    if (!frame || !phone || phone.readyState !== phone.OPEN) {
      return
    }
    if (phone.bufferedAmount > GATEWAY_LINK_MAX_BUFFERED_BYTES) {
      phone.terminate()
      return
    }
    phone.send(frame.text ? frame.data.toString('utf8') : frame.data, { binary: !frame.text })
  }

  private async answer(session: OriginSession, message: GatewayLinkControl): Promise<void> {
    const { linkId, open } = session.entry
    // Older peers asked the relay for its own task credentials while pairing a computer.
    if (message.type === 'phoneOffer') {
      this.control(session.socket, { type: 'phoneOffered', id: message.id, code: null })
    } else if (message.type === 'usageAsked' && !open) {
      const { relay } = await this.options.store.read()
      const computers = relay.filter((other) => {
        if (other.linkId === linkId) {
          return false
        }
        const session = this.sessions.get(other.linkId)
        return (
          (!other.open && !other.released) ||
          !!session?.phones.size ||
          (other.open && !other.released && session !== undefined)
        )
      }).length
      const phones = this.options.connectedPhones?.()
      this.control(session.socket, { type: 'usage', id: message.id, computers, phones })
    } else if (message.type === 'release' || message.type === 'claim') {
      const released = message.type === 'release' ? true : undefined
      session.carrying = message.type === 'claim' || message.carry !== false
      if (!session.carrying) {
        for (const phone of session.phones.values()) {
          phone.terminate()
        }
      }
      await this.options.store.update((state) => ({
        ...state,
        relay: state.relay.map((entry) =>
          entry.linkId === linkId ? { ...entry, released } : entry
        )
      }))
    } else if (message.type === 'leave') {
      await this.remove(linkId)
    }
  }

  private control(socket: WebSocket, message: GatewayLinkControl): void {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify(message))
    }
  }

  private end(session: OriginSession): void {
    if (this.sessions.get(session.entry.linkId) === session) {
      this.sessions.delete(session.entry.linkId)
    }
    for (const phone of session.phones.values()) {
      phone.terminate()
    }
    session.phones.clear()
    session.socket.terminate()
  }

  private probe(): void {
    for (const session of this.sessions.values()) {
      if (!session.alive) {
        this.end(session)
        continue
      }
      session.alive = false
      session.socket.ping()
    }
  }
}
