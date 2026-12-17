// Cloud gateway side of the gateway link: computers connect out to it, and phones that cannot reach
// a computer directly are joined to that computer's connection. Frames pass through unopened.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  GATEWAY_LINK_KEEPALIVE_MS,
  GATEWAY_LINK_MAX_BUFFERED_BYTES,
  GATEWAY_LINK_MAX_STREAMS,
  GatewayLinkControlSchema,
  decodeGatewayLinkFrame,
  encodeGatewayLinkFrame,
  type GatewayLinkControl
} from '../../../shared/gateway/gateway-link-v1'
import type { GatewayLinkRelayEntry, GatewayLinkStore } from './gateway-link-store'
import { refuseGatewayLinkUpgrade, gatewayLinkBuffer } from './gateway-link-upgrade'

type Options = {
  store: GatewayLinkStore
  descriptor: () => Promise<{ gatewayId: string; displayLabel: string }>
  maxPayload: number
  now: () => number
  connectedPhones?: () => number
  /** Carry any computer that asks, without a code. Such computers get no rights on this gateway. */
  publicLinks?: boolean
}

export type OriginSession = {
  socket: WebSocket
  entry: GatewayLinkRelayEntry
  phones: Map<number, WebSocket>
  nextStream: number
  alive: boolean
  carrying: boolean
}

export abstract class GatewayRelaySessions {
  protected readonly server: WebSocketServer
  protected readonly sessions = new Map<string, OriginSession>()
  private keepalive?: ReturnType<typeof setInterval>
  protected closed = false

  constructor(protected readonly options: Options) {
    // Link frames carry a five byte header on top of the largest frame a phone may send.
    this.server = new WebSocketServer({ noServer: true, maxPayload: options.maxPayload + 5 })
  }

  protected register(session: OriginSession): void {
    this.sessions.set(session.entry.linkId, session)
    this.keepalive ??= setInterval(() => this.probe(), GATEWAY_LINK_KEEPALIVE_MS).unref()
  }

  close(): void {
    this.closed = true
    clearInterval(this.keepalive)
    for (const session of this.sessions.values()) {
      this.end(session)
    }
    // Include computers still waiting for their first message.
    for (const socket of this.server.clients) {
      socket.terminate()
    }
    this.server.close()
  }

  protected async acceptPhone(
    token: string,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer
  ): Promise<void> {
    // Compare digests so the lookup does not reveal how much of a guessed address matched.
    const digest = createHash('sha256').update(token).digest()
    const { relay } = await this.options.store.read()
    const entry = relay.find((other) =>
      timingSafeEqual(createHash('sha256').update(other.tunnelToken).digest(), digest)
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
        session.socket.send(encodeGatewayLinkFrame(stream, gatewayLinkBuffer(data), !binary), {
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

  protected fromOrigin(session: OriginSession, data: Buffer, binary: boolean): void {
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

  abstract remove(linkId: string | undefined): Promise<{ removed: number }>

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
      if (session.entry.released !== released) {
        session.entry = { ...session.entry, released }
        await this.options.store.update((state) => ({
          ...state,
          relay: state.relay.map((entry) =>
            entry.linkId === linkId ? { ...entry, released } : entry
          )
        }))
      }
    } else if (message.type === 'leave') {
      await this.remove(linkId)
    }
  }

  protected control(socket: WebSocket, message: GatewayLinkControl): void {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify(message))
    }
  }

  protected end(session: OriginSession): void {
    if (this.sessions.get(session.entry.linkId) === session) {
      this.sessions.delete(session.entry.linkId)
      if (this.sessions.size === 0) {
        clearInterval(this.keepalive)
        this.keepalive = undefined
      }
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
