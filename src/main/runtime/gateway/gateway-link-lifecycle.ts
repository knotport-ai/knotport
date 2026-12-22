import type WebSocket from 'ws'
import {
  GATEWAY_LINK_SCHEMA_VERSION,
  type GatewayLinkControl,
  type GatewayLinkFailureReason
} from '../../../shared/gateway/gateway-link-v1'
import { GatewayLinkConnection, gatewayLinkHandshake } from './gateway-link-connection'
import { GatewayNetworkRefusal } from './gateway-network-error'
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

export type Former = {
  entry: GatewayLinkFormerEntry
  connection: GatewayLinkConnection | null
  timer?: ReturnType<typeof setTimeout>
}
/** A replaced gateway keeps carrying phones this long, so one that was away can learn of the new one. */
export const CARRY_MS = 24 * 60 * 60_000
/** Once the owner has chosen, connected phones still need one lease to hear of the new route. */
const SETTLED_CARRY_MS = 45_000
const MAX_REMOVED = 16
export type LinkChoice = 'remove' | 'keep'

export const invalid = (
  message: string,
  reason?: GatewayLinkFailureReason
): GatewayNetworkRefusal =>
  new GatewayNetworkRefusal('gateway_invalid_request', message, reason ? { reason } : undefined)

export function sendAndClose(socket: WebSocket, message: GatewayLinkControl): void {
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
export abstract class GatewayLinkLifecycle {
  protected current: GatewayLinkConnection | null = null
  protected former: Former[] = []
  protected removed: string[] = []
  protected lastError: string | undefined
  protected retry: ReturnType<typeof setTimeout> | undefined
  protected closed = false
  /** Internet access needs a gateway address from the owner; without one nothing is dialed. */
  protected publicAccess = false
  protected publicUrl: string | null = null
  protected enrolling: Promise<void> | undefined
  private turn: Promise<unknown> = Promise.resolve()

  constructor(protected readonly options: Options) {}

  protected connection(entry: GatewayLinkOriginEntry): GatewayLinkConnection {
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

  protected save(): Promise<unknown> {
    return this.options.store.update((state) => ({
      ...state,
      origin: this.current?.entry ?? null,
      former: this.former.map(({ entry }) => entry),
      removed: this.removed
    }))
  }

  /** One change of gateway at a time, whether it comes from this computer or from a phone. */
  protected exclusive<T>(change: () => Promise<T>): Promise<T> {
    const next = this.turn.catch(() => {}).then(change)
    this.turn = next
    return next
  }

  protected async settleSaved(former: Former, choice: LinkChoice): Promise<void> {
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

  protected keptGateway(gatewayId: string): Former {
    const former = this.former.find(
      ({ entry }) => entry.relayGatewayId === gatewayId && entry.state !== 'removing'
    )
    if (!former) {
      throw invalid('That gateway is no longer saved on this computer.', 'not_saved')
    }
    return former
  }

  protected async replaceCurrent(next: GatewayLinkConnection, start: () => void): Promise<void> {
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

  /** Remembers a gateway this computer no longer uses. One entered by address is just let go. */
  protected leaveBehind(connection: GatewayLinkConnection, carryUntil: number): Former | undefined {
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
  protected async checkUse(former: Former): Promise<void> {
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

  protected scheduleEnd(former: Former): void {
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

  protected stopFormer(former: Former): void {
    clearTimeout(former.timer)
    former.connection?.close()
    former.connection = null
  }

  protected discard(former: Former): void {
    this.stopFormer(former)
    this.former = this.former.filter((other) => other !== former)
  }
}
