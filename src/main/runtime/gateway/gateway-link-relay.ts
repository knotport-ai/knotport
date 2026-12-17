// Cloud gateway side of the gateway link: computers connect out to it, and phones that cannot reach
// a computer directly are joined to that computer's connection. Frames pass through unopened.
import { randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { WebSocket } from 'ws'
import {
  GATEWAY_LINK_HELLO_TIMEOUT_MS,
  GATEWAY_LINK_MAX_LINKS,
  GATEWAY_LINK_MAX_PUBLIC_LINKS,
  GATEWAY_LINK_OFFER_LIFETIME_MS,
  GATEWAY_LINK_ORIGIN_PATH,
  GATEWAY_LINK_SCHEMA_VERSION,
  GATEWAY_LINK_TUNNEL_PATH,
  GatewayLinkHelloSchema,
  encodeGatewayLinkOffer,
  gatewayLinkBaseUrl,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import { GatewayNetworkRefusal } from './gateway-network-error'
import {
  gatewayLinkSecretMatches,
  hashGatewayLinkSecret,
  type GatewayLinkRelayEntry
} from './gateway-link-store'
import { refuseGatewayLinkUpgrade, gatewayLinkBuffer } from './gateway-link-upgrade'
import { GatewayRelaySessions, type OriginSession } from './gateway-link-relay-sessions'

export class GatewayLinkRelay extends GatewayRelaySessions {
  private readonly tickets = new Map<string, number>()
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
      void this.admitOrigin(socket, binary ? null : gatewayLinkBuffer(data).toString('utf8')).catch(
        () => socket.terminate()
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
      // If at the link cap, reclaim the oldest disconnected released slot before refusing.
      let full = false
      const state = await this.options.store.update((current) => {
        const remaining = current.relay.filter((other) => other.gatewayId !== gatewayId)
        const managed = remaining.filter((other) => !other.open)
        if (managed.length < GATEWAY_LINK_MAX_LINKS) {
          return { ...current, relay: [...remaining, fresh] }
        }
        const stale = managed
          .filter((other) => other.released && !this.sessions.has(other.linkId))
          .toSorted((a, b) => a.linkedAt - b.linkedAt)[0]
        if (!stale) {
          full = true
          return current
        }
        return {
          ...current,
          relay: [...remaining.filter((other) => other.linkId !== stale.linkId), fresh]
        }
      })
      if (full) {
        return refuse('full')
      }
      for (const session of this.sessions.values()) {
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
    socket.on('message', (data, binary) =>
      this.fromOrigin(session, gatewayLinkBuffer(data), binary)
    )
    socket.on('close', () => this.end(session))
    const { gatewayId, displayLabel } = await this.options.descriptor()
    this.control(socket, {
      type: 'ready',
      tunnelToken: entry.tunnelToken,
      relayGatewayId: gatewayId,
      relayLabel: displayLabel
    })
  }
}
