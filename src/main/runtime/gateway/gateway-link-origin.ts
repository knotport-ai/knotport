// Computer side of the gateway link: the cloud gateway this computer uses now, and the ones it has
// left. A gateway it left is never dropped in silence: the owner chooses whether to remove it, and
// until phones have heard of the change they can still arrive through it.
import { randomBytes, randomUUID } from 'node:crypto'
import type WebSocket from 'ws'
import {
  GATEWAY_LINK_SCHEMA_VERSION,
  GATEWAY_LINK_TUNNEL_PATH,
  decodeGatewayLinkOffer,
  gatewayLinkBaseUrl,
  type GatewayLinkControl,
  type GatewayLinkFailureReason,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import type { GatewayProbe } from '../../../shared/gateway/gateway-network-v1'
import { GatewayLinkConnection, gatewayLinkHandshake } from './gateway-link-connection'
import { GatewayNetworkRefusal, gatewayGrantRefusal } from './gateway-network-error'
import type {
  GatewayLinkFormerEntry,
  GatewayLinkOriginEntry,
  GatewayLinkStore
} from './gateway-link-store'

type Options = {
  store: GatewayLinkStore
  descriptor: () => Promise<{ gatewayId: string; displayLabel: string }>
  /** This computer's own listener, such as ws://127.0.0.1:7768; null while it is not listening. */
  localEndpoint: () => string | null
  maxPayload: number
  now: () => number
  changed: () => void
  publicUrl?: () => string | null
}

type Former = {
  entry: GatewayLinkFormerEntry
  connection: GatewayLinkConnection | null
  timer?: ReturnType<typeof setTimeout>
}

const RETRY_MS = 30_000
/** A replaced gateway keeps carrying phones this long, so one that was away can learn of the new one. */
const CARRY_MS = 24 * 60 * 60_000
/** Once the owner has chosen, connected phones still need one lease to hear of the new route. */
const SETTLED_CARRY_MS = 45_000
const MAX_REMOVED = 16
type LinkChoice = 'remove' | 'keep'

const invalid = (message: string, reason?: GatewayLinkFailureReason): GatewayNetworkRefusal =>
  new GatewayNetworkRefusal('gateway_invalid_request', message, reason ? { reason } : undefined)

function sendAndClose(socket: WebSocket, message: GatewayLinkControl): void {
  socket.on('error', () => {})
  const finish = (): void => {
    socket.close()
    setTimeout(() => socket.terminate(), 2_000).unref()
  }
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(message), finish)
  } else {
    socket.terminate()
  }
}

export class GatewayLinkOrigin {
  private current: GatewayLinkConnection | null = null
  private former: Former[] = []
  private removed: string[] = []
  private lastError: string | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private closed = false
  /** Internet access needs a gateway address from the owner; without one nothing is dialed. */
  private publicAccess = false
  private publicUrl: string | null = null
  private enrolling: Promise<void> | undefined
  private turn: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: Options) {}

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

  private connection(entry: GatewayLinkOriginEntry): GatewayLinkConnection {
    const connection: GatewayLinkConnection = new GatewayLinkConnection(entry, {
      localEndpoint: this.options.localEndpoint,
      maxPayload: this.options.maxPayload,
      changed: () => {
        const former = this.former.find((other) => other.connection === connection)
        if (former?.entry.state === 'asking' && former.entry.otherComputers === null) {
          void this.checkUse(former)
        }
        this.options.changed()
      },
      renamed: ({ tunnelToken, relayLabel }) => {
        const former = this.former.find((other) => other.connection === connection)
        if (former) {
          former.entry = { ...former.entry, tunnelToken, relayLabel }
        }
        void this.save().catch(() => {})
      }
    })
    return connection
  }

  private save(): Promise<unknown> {
    return this.options.store.update((state) => ({
      ...state,
      origin: this.current?.entry ?? null,
      former: this.former.map(({ entry }) => entry),
      removed: this.removed
    }))
  }

  /** One change of gateway at a time, whether it comes from this computer or from a phone. */
  private exclusive<T>(change: () => Promise<T>): Promise<T> {
    const next = this.turn.catch(() => {}).then(change)
    this.turn = next
    return next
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

  private async handshakePublic(url: string): Promise<{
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

  private async commitPublic(url: string, socket: WebSocket, entry: GatewayLinkOriginEntry): Promise<void> {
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
  tunnelEndpoint(): string | undefined {
    const entry = this.current?.entry
    return entry?.tunnelToken
      ? `${entry.url}${GATEWAY_LINK_TUNNEL_PATH}${entry.tunnelToken}`
      : undefined
  }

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

  /** Redeems a code and either activates the gateway or saves it for later. */
  join(code: string, activate = true): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      const offer = decodeGatewayLinkOffer(code)
      if (!offer) {
        throw invalid(
          'That is not a gateway link code. Copy the whole code the cloud gateway printed.',
          'invalid_code'
        )
      }
      if (offer.expiresAt <= this.options.now()) {
        throw invalid('That code has expired. Ask the cloud gateway for a new one.', 'expired_code')
      }
      if (!activate && this.current?.entry.relayGatewayId === offer.gatewayId && !this.current.entry.open) {
        return this.status()
      }
      const { gatewayId, displayLabel } = await this.options.descriptor()
      if (offer.gatewayId === gatewayId) {
        throw invalid('A gateway cannot be linked to itself.', 'self_link')
      }
      const linkId = randomUUID()
      const secret = randomBytes(32).toString('base64url')
      const ready = await gatewayLinkHandshake(
        offer.url,
        {
          type: 'enroll',
          schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
          ticket: offer.ticket,
          linkId,
          secret,
          gatewayId,
          displayLabel
        },
        this.options.maxPayload
      )
      if (this.closed) {
        ready.socket.terminate()
        throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is closed.')
      }
      if (ready.control.relayGatewayId !== offer.gatewayId) {
        ready.socket.terminate()
        throw invalid(
          'The cloud gateway that answered is not the one that issued this code.',
          'wrong_gateway'
        )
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
      if (activate) {
        const next = this.connection(entry)
        await this.replaceCurrent(next, () => next.start(ready.socket))
      } else {
        // Mark the new enrollment idle on the relay, even though it has not carried any phones.
        sendAndClose(ready.socket, { type: 'release', carry: false })
        await this.saveInactive(entry)
      }
      return this.status()
    })
  }

  private async saveInactive(entry: GatewayLinkOriginEntry): Promise<void> {
    const gatewayId = entry.relayGatewayId
    const saved: GatewayLinkFormerEntry = {
      ...entry,
      state: 'kept',
      carryUntil: 0,
      otherComputers: null
    }
    await this.options.store.update((state) => ({
      ...state,
      former: [...(state.former ?? []).filter((link) => link.relayGatewayId !== gatewayId), saved],
      removed: state.removed?.filter((id) => id !== gatewayId)
    }))
    for (const former of this.former.filter((link) => link.entry.relayGatewayId === gatewayId)) {
      this.discard(former)
    }
    this.former.push({ entry: saved, connection: null })
    this.removed = this.removed.filter((id) => id !== gatewayId)
    this.options.changed()
  }

  /** Goes back to a gateway this computer left but kept. The present one stays if that fails. */
  use(gatewayId: string): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      const former = this.keptGateway(gatewayId)
      const {
        state: _,
        carryUntil: _until,
        otherComputers: _others,
        otherPhones: _phones,
        ...entry
      } = former.entry
      let next = former.connection
      let start = (): void => {}
      if (!next?.connected) {
        const ready = await gatewayLinkHandshake(
          entry.url,
          {
            type: 'resume',
            schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
            linkId: entry.linkId,
            secret: entry.secret
          },
          this.options.maxPayload
        )
        if (this.closed) {
          ready.socket.terminate()
          throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is closed.')
        }
        if (ready.control.relayGatewayId !== entry.relayGatewayId) {
          ready.socket.terminate()
          throw invalid('The cloud gateway that answered is not the saved gateway.', 'wrong_gateway')
        }
        next?.close()
        const { tunnelToken, relayLabel } = ready.control
        const fresh = this.connection({ ...entry, tunnelToken, relayLabel })
        next = fresh
        start = () => fresh.start(ready.socket)
      }
      former.connection = null
      const reclaimed = next
      await this.replaceCurrent(reclaimed, () => {
        start()
        reclaimed.claim()
      })
      return this.status()
    })
  }

  leave(): Promise<{ left: boolean }> {
    return this.exclusive(() => this.leaveCurrent('remove'))
  }

  /** The owner's answer about a gateway this computer left, given here or on a phone. */
  settle(
    gatewayId: string,
    choice: LinkChoice,
    { admit, includeCurrent = false }: { admit?: () => boolean; includeCurrent?: boolean } = {}
  ): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      if (admit && !admit()) {
        throw gatewayGrantRefusal()
      }
      if (
        includeCurrent &&
        this.current?.entry.relayGatewayId === gatewayId &&
        !this.current.entry.open
      ) {
        await this.leaveCurrent(choice, { disablePublicFallback: true })
        return this.status()
      }
      if (choice === 'remove' && this.removed.includes(gatewayId)) {
        return this.status()
      }
      await this.settleSaved(this.keptGateway(gatewayId), choice)
      return this.status()
    })
  }

  private async settleSaved(former: Former, choice: LinkChoice): Promise<void> {
    const { relayGatewayId } = former.entry
    former.entry = {
      ...former.entry,
      state: choice === 'remove' ? 'removing' : 'kept',
      carryUntil: Math.min(former.entry.carryUntil, this.options.now() + SETTLED_CARRY_MS)
    }
    if (choice === 'remove') {
      this.removed = [...this.removed.filter((id) => id !== relayGatewayId), relayGatewayId].slice(
        -MAX_REMOVED
      )
    }
    await this.save()
    if (choice === 'remove' && (!former.connection?.phones || former.entry.carryUntil === 0)) {
      await this.end(former)
    } else if (former.entry.carryUntil > this.options.now()) {
      this.scheduleEnd(former)
    } else {
      this.stopFormer(former)
    }
    this.options.changed()
  }

  private keptGateway(gatewayId: string): Former {
    const former = this.former.find(
      ({ entry }) => entry.relayGatewayId === gatewayId && entry.state !== 'removing'
    )
    if (!former) {
      throw invalid('That gateway is no longer saved on this computer.', 'not_saved')
    }
    return former
  }

  private async replaceCurrent(next: GatewayLinkConnection, start: () => void): Promise<void> {
    const before = this.current
    const { relayGatewayId } = next.entry
    clearTimeout(this.retry)
    this.lastError = undefined
    for (const former of this.former.filter((o) => o.entry.relayGatewayId === relayGatewayId)) {
      this.discard(former)
    }
    this.removed = this.removed.filter((other) => other !== relayGatewayId)
    this.current = next
    const left =
      before && before.entry.relayGatewayId !== relayGatewayId
        ? this.leaveBehind(before, this.options.now() + CARRY_MS)
        : undefined
    if (!left) {
      before?.close()
    }
    start()
    await this.save()
    if (left) {
      await this.checkUse(left)
    }
  }

  private async leaveCurrent(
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

  /** Remembers a gateway this computer no longer uses. One entered by address is just let go. */
  private leaveBehind(connection: GatewayLinkConnection, carryUntil: number): Former | undefined {
    if (connection.entry.open) {
      connection.send({ type: 'leave' })
      connection.close()
      return undefined
    }
    connection.release(carryUntil > this.options.now())
    const former: Former = {
      entry: { ...connection.entry, state: 'asking', carryUntil, otherComputers: null },
      connection
    }
    this.former.push(former)
    if (carryUntil > 0) {
      this.scheduleEnd(former)
    }
    return former
  }

  /** The owner is asked only about a gateway that no other device relies on. */
  private async checkUse(former: Former): Promise<void> {
    const others = (await former.connection?.otherDevices()) ?? null
    if (others === null || !this.former.includes(former) || former.entry.state !== 'asking') {
      return
    }
    former.entry = {
      ...former.entry,
      otherComputers: others.computers,
      otherPhones: others.phones,
      ...(others.computers + others.phones > 0 ? { state: 'kept' as const } : {})
    }
    await this.save()
    this.options.changed()
  }

  private scheduleEnd(former: Former): void {
    clearTimeout(former.timer)
    const wait = Math.max(0, former.entry.carryUntil - this.options.now())
    former.timer = setTimeout(
      () => void this.exclusive(() => this.end(former)).catch(() => {}),
      // A removal that was cut short by a restart first needs its connection back.
      former.entry.state === 'removing' ? Math.max(wait, 5_000) : wait
    )
    former.timer.unref()
  }

  /** Stops carrying phones through a former gateway and, when it is being removed, tells it so. */
  private async end(former: Former): Promise<void> {
    if (this.closed || !this.former.includes(former)) {
      return
    }
    if (former.entry.state !== 'removing') {
      this.stopFormer(former)
      return
    }
    const connected = former.connection?.connected === true
    if (connected) {
      former.connection?.send({ type: 'leave' })
    }
    const { url, linkId, secret } = former.entry
    this.discard(former)
    await this.save()
    this.options.changed()
    if (!connected) {
      // Notify the relay off-lock so an offline gateway never stalls other link actions for 10s.
      void this.notifyRelayLeave(url, linkId, secret)
    }
  }

  private async notifyRelayLeave(url: string, linkId: string, secret: string): Promise<void> {
    if (this.closed) {
      return
    }
    const ready = await gatewayLinkHandshake(
      url,
      { type: 'resume', schemaVersion: GATEWAY_LINK_SCHEMA_VERSION, linkId, secret },
      this.options.maxPayload
    ).catch(() => null)
    if (!ready) {
      return
    }
    if (this.closed) {
      ready.socket.terminate()
      return
    }
    sendAndClose(ready.socket, { type: 'leave' })
  }

  private stopFormer(former: Former): void {
    clearTimeout(former.timer)
    former.connection?.close()
    former.connection = null
  }

  private discard(former: Former): void {
    this.stopFormer(former)
    this.former = this.former.filter((other) => other !== former)
  }
}
