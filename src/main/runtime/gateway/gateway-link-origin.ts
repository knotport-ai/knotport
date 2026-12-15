// Computer side of the gateway link: one outbound connection to the cloud gateway. Each phone that
// arrives over it is given an ordinary loopback connection to this computer's own listener, so
// pairing, device keys and end-to-end encryption work exactly as they do on the local network.
import { randomBytes, randomUUID } from 'node:crypto'
import {
  GATEWAY_LINK_SCHEMA_VERSION,
  GATEWAY_LINK_TUNNEL_PATH,
  decodeGatewayLinkOffer,
  gatewayLinkBaseUrl,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import type { GatewayLinkOriginEntry, GatewayLinkStore } from './gateway-link-store'
import { GatewayLinkConnection, RETRY_MAX_MS } from './gateway-link-connection'
import { GatewayNetworkRefusal } from './gateway-network-error'

export type GatewayLinkOptions = {
  store: GatewayLinkStore
  descriptor: () => Promise<{ gatewayId: string; displayLabel: string }>
  /** This computer's own listener, such as ws://127.0.0.1:7768; null while it is not listening. */
  localEndpoint: () => string | null
  maxPayload: number
  now: () => number
  changed: () => void
  /** The built-in public relay, or null when this build has none. */
  publicUrl: () => string | null
}

const invalid = (message: string): GatewayNetworkRefusal =>
  new GatewayNetworkRefusal('gateway_invalid_request', message)

export class GatewayLinkOrigin extends GatewayLinkConnection {
  private publicAccess = false
  async start(): Promise<void> {
    const state = await this.options.store.read()
    if (this.closed) {
      return
    }
    const relay = this.options.publicUrl()
    const entry = state.origin
    this.entry =
      entry &&
      gatewayLinkBaseUrl(entry.url) === entry.url &&
      (!entry.open || (state.publicAccess && entry.url === relay))
        ? entry
        : null
    this.publicAccess = state.publicAccess === true && relay !== null
    if (this.entry) {
      this.dial()
    } else if (this.publicAccess) {
      this.enrollPublicSoon(0)
    }
  }

  /** The owner's switch: reach this computer from the internet through the built-in relay. */
  async setPublic(enabled: boolean): Promise<GatewayLinkStatus> {
    if (enabled && !this.options.publicUrl()) {
      throw invalid('No public relay is configured. Link a cloud gateway instead.')
    }
    await this.options.store.update((state) => ({ ...state, publicAccess: enabled }))
    this.publicAccess = enabled
    clearTimeout(this.retry)
    if (enabled && !this.entry) {
      try {
        await this.enrollPublic()
      } catch (error) {
        // A switch that could not be turned on reads as off, with the reason shown once.
        await this.options.store.update((state) => ({ ...state, publicAccess: false }))
        this.publicAccess = false
        throw error
      }
    } else if (!enabled && this.entry?.open) {
      await this.leave()
    }
    this.options.changed()
    return this.status()
  }

  private async enrollPublic(): Promise<void> {
    const url = this.options.publicUrl()
    if (!url) {
      throw invalid('This build has no public relay. Link a cloud gateway instead.')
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
    if (this.entry || !this.publicAccess || this.closed) {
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
      publicRelayConfigured: this.options.publicUrl() !== null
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
    // Internet access outlives the owner's gateway: fall back to the built-in relay.
    if (this.publicAccess) {
      this.enrollPublicSoon(0)
    }
    return { left: had }
  }
}
