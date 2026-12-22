import { randomBytes, randomUUID } from 'node:crypto'
import type WebSocket from 'ws'
import {
  GATEWAY_LINK_SCHEMA_VERSION,
  gatewayLinkBaseUrl,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import type { GatewayProbe } from '../../../shared/gateway/gateway-network-v1'
import { gatewayLinkHandshake } from './gateway-link-connection'
import type { GatewayLinkOriginEntry } from './gateway-link-store'
import {
  GatewayLinkLifecycle,
  type Former,
  type LinkChoice,
  invalid
} from './gateway-link-lifecycle'

const RETRY_MS = 30_000
export abstract class GatewayLinkPublicAccess extends GatewayLinkLifecycle {
  async start(): Promise<void> {
    const state = await this.options.store.read()
    if (this.closed) {
      return
    }
    this.publicUrl = gatewayLinkBaseUrl(state.publicUrl ?? this.options.publicUrl?.() ?? '')
    this.publicAccess = state.publicAccess === true && this.publicUrl !== null
    this.removed = state.removed ?? []
    const saved = state.origin
    let entry = saved && gatewayLinkBaseUrl(saved.url) === saved.url ? saved : null
    if (entry?.open && (!this.publicAccess || entry.url !== this.publicUrl || !state.publicUrl)) {
      // Enrolled by an early build at an address the owner never chose.
      await this.options.store.update((current) => ({ ...current, origin: null }))
      entry = null
      this.publicAccess = false
    }
    if (entry) {
      this.current = this.connection(entry)
      this.current.start()
    } else if (this.publicAccess) {
      this.enrollPublicSoon(0)
    }
    for (const left of state.former ?? []) {
      if (gatewayLinkBaseUrl(left.url) !== left.url) {
        continue
      }
      const former: Former = { entry: left, connection: null }
      this.former.push(former)
      if (left.state === 'removing' || left.carryUntil > this.options.now()) {
        former.connection = this.connection(left)
        former.connection.release(left.carryUntil > this.options.now())
        former.connection.start()
        this.scheduleEnd(former)
      }
    }
  }

  /** Opens the internet route for the pairing code about to be shown; quick to give up offline. */
  async ensureRoute(timeoutMs: number): Promise<void> {
    if (this.current || !this.publicAccess || this.closed) {
      return
    }
    this.enrolling ??= this.enrollPublicBackground().finally(() => {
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
  setPublic(enabled: boolean, url?: string): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      const before = { publicAccess: this.publicAccess, publicUrl: this.publicUrl }
      const normalized = url === undefined ? this.publicUrl : gatewayLinkBaseUrl(url)
      if (url !== undefined && normalized === null) {
        throw invalid('Use a secure gateway address for public hosts.', 'insecure_address')
      }
      const next = { publicAccess: enabled, publicUrl: normalized }
      if (enabled && next.publicUrl === null) {
        throw invalid(
          'Internet access needs the address of a gateway. Enter one, or link your own.',
          'address_required'
        )
      }
      await this.savePublic(next)
      clearTimeout(this.retry)
      const moved = next.publicUrl !== before.publicUrl
      if (this.current?.entry.open && (!enabled || moved)) {
        await this.leaveCurrent()
        clearTimeout(this.retry)
      }
      if (enabled && !this.current && next.publicUrl) {
        try {
          await this.enrollPublicExclusive(next.publicUrl)
        } catch (error) {
          // A switch that could not be turned on goes back to what it was, with the reason shown once.
          await this.savePublic(before)
          if (before.publicAccess) {
            this.enrollPublicSoon(0)
          }
          throw error
        }
      }
      this.options.changed()
      return this.status()
    })
  }

  protected async savePublic(next: {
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

  protected async handshakePublic(url: string): Promise<{
    socket: WebSocket
    entry: GatewayLinkOriginEntry
  }> {
    const { gatewayId, displayLabel } = await this.options.descriptor()
    const linkId = randomUUID()
    const secret = randomBytes(32).toString('base64url')
    const ready = await gatewayLinkHandshake(
      url,
      {
        type: 'open',
        schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
        linkId,
        secret,
        gatewayId,
        displayLabel
      },
      this.options.maxPayload
    )
    return {
      socket: ready.socket,
      entry: {
        linkId,
        url,
        secret,
        relayGatewayId: ready.control.relayGatewayId,
        relayLabel: ready.control.relayLabel,
        tunnelToken: ready.control.tunnelToken,
        linkedAt: this.options.now(),
        open: true
      }
    }
  }

  private async commitPublic(
    url: string,
    socket: WebSocket,
    entry: GatewayLinkOriginEntry
  ): Promise<void> {
    if (this.current || !this.publicAccess || this.publicUrl !== url || this.closed) {
      socket.terminate()
      return
    }
    await this.options.store.update((state) => ({ ...state, origin: entry }))
    if (this.current || !this.publicAccess || this.publicUrl !== url || this.closed) {
      socket.terminate()
      return
    }
    this.current = this.connection(entry)
    this.current.start(socket)
  }

  /** Runs inside `this.exclusive()` during explicit `setPublic(true)`. */
  private async enrollPublicExclusive(url: string): Promise<void> {
    const { socket, entry } = await this.handshakePublic(url)
    await this.commitPublic(url, socket, entry)
  }

  /** Handshakes off-lock so slow public relays never stall user actions, then commits exclusively. */
  private async enrollPublicBackground(): Promise<void> {
    const url = this.publicUrl
    if (!url || this.current || !this.publicAccess || this.closed) {
      return
    }
    const { socket, entry } = await this.handshakePublic(url)
    await this.exclusive(() => this.commitPublic(url, socket, entry))
  }

  /** Keeps trying in the background: the switch stays on through a relay that is briefly away. */
  private enrollPublicSoon(delayMs: number): void {
    clearTimeout(this.retry)
    this.retry = setTimeout(() => {
      if (this.closed || this.current || !this.publicAccess) {
        return
      }
      void this.enrollPublicBackground().catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : 'The link failed.'
        this.options.changed()
        this.enrollPublicSoon(RETRY_MS)
      })
    }, delayMs)
    this.retry.unref()
  }

  close(): void {
    this.closed = true
    clearTimeout(this.retry)
    this.current?.close()
    for (const former of this.former) {
      clearTimeout(former.timer)
      former.connection?.close()
    }
  }

  /** The address a phone uses to reach this computer through the cloud gateway, once linked. */
  status(): GatewayLinkStatus {
    const entry = this.current?.entry
    const lastError = this.current ? this.current.lastError : this.lastError
    return {
      role: 'origin',
      link:
        this.current && entry
          ? {
              linkId: entry.linkId,
              url: entry.url,
              relayGatewayId: entry.relayGatewayId,
              relayLabel: entry.relayLabel,
              linkedAt: entry.linkedAt,
              connected: this.current.connected,
              phones: this.current.phones,
              ...(lastError ? { lastError } : {}),
              ...(entry.open ? { open: true } : {})
            }
          : null,
      publicAccess: this.publicAccess,
      publicUrl: this.publicUrl,
      publicRelayConfigured: this.publicUrl !== null,
      former: this.former.flatMap(({ entry: left }) =>
        left.state === 'removing'
          ? []
          : [
              {
                gatewayId: left.relayGatewayId,
                label: left.relayLabel,
                url: left.url,
                state: left.otherComputers === null ? 'kept' : left.state,
                otherComputers: left.otherComputers,
                otherPhones: left.otherPhones
              }
            ]
      )
    }
  }

  /** What phones learn with every lease, so their list of gateways follows this computer's. */
  forPhones(): Pick<GatewayProbe, 'cloudGateway' | 'formerGateways'> {
    const entry = this.current?.entry
    return {
      cloudGateway: entry
        ? {
            gatewayId: entry.relayGatewayId,
            label: entry.relayLabel,
            connected: this.current?.connected === true
          }
        : null,
      formerGateways: [
        ...this.former.flatMap(({ entry: { state, relayGatewayId, relayLabel, otherComputers } }) =>
          state === 'removing'
            ? []
            : [
                {
                  gatewayId: relayGatewayId,
                  label: relayLabel,
                  state: otherComputers === null ? 'kept' : state
                }
              ]
        ),
        ...this.removed.map((gatewayId) => ({ gatewayId, state: 'removed' as const }))
      ]
    }
  }

  protected async leaveCurrent(
    choice?: LinkChoice,
    { disablePublicFallback = false }: { disablePublicFallback?: boolean } = {}
  ): Promise<{ left: boolean }> {
    const before = this.current
    this.current = null
    clearTimeout(this.retry)
    this.lastError = undefined
    if (disablePublicFallback && this.publicAccess) {
      await this.savePublic({ publicAccess: false, publicUrl: this.publicUrl })
    }
    // Unlinking means now: the phones it carried are let go before anything else happens.
    before?.stopCarrying()
    const left = before && this.leaveBehind(before, 0)
    if (left && choice) {
      await this.settleSaved(left, choice)
    } else {
      await this.save()
      if (left) {
        await this.checkUse(left)
        this.stopFormer(left)
      }
    }
    this.options.changed()
    // Internet access outlives the owner's gateway unless explicitly turned off on disconnect/remove.
    if (this.publicAccess) {
      this.enrollPublicSoon(0)
    }
    return { left: before !== null }
  }
}
