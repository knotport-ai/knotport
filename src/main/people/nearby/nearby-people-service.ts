import type {
  NearbyDecision,
  NearbyResult,
  NearbySnapshot,
  NearbyState
} from '../../../shared/conversations/nearby-people'
import type { WithSyncAuth } from '../people-account-ops'
import { issueNearbyIdentity, nearbyAuthorization, type NearbyCloud } from './nearby-cloud'
import { nearbyInterfaces, nearbyPermissionDenied, type LanInterface } from './nearby-discovery'
import { EXPIRED, OFFLINE, OK, UNAVAILABLE, retryable } from './nearby-errors'
import {
  receiveNearbyExchange,
  requestNearbyExchange,
  type NearbyExchange,
  type NearbyIdentity,
  type NearbySigner
} from './nearby-exchange'
import { NearbyLanes } from './nearby-lanes'
import { NEARBY_VISIBILITY_SECONDS, nearbyTime } from './nearby-protocol'
import { connectNearbyPeer, type NearbySocket } from './nearby-transport'
import { NearbyWindow } from './nearby-window'
import { NearbyWake } from './nearby-wake'

const MAX_PENDING = 8
const MAX_RECENT_SESSIONS = 128

type NearbyPorts = {
  account: () => string | null
  withAuth: WithSyncAuth
  cloud: NearbyCloud
  signer: () => Promise<{ publicKey: string; sign: NearbySigner }>
  onChanged: (snapshot: NearbySnapshot) => void
  onAccepted: () => void
  isContact: (accountId: string) => boolean
  testInterfaces?: () => LanInterface[]
}

export class NearbyPeopleService {
  private visibility: NearbyWindow | null = null
  private state: NearbyState = 'off'
  private revision = 0
  private network: string | null = null
  private readonly wake = new NearbyWake(() => this.tick())
  private readonly lanes: NearbyLanes
  private readonly handshakes = new Set<NearbySocket>()
  private readonly busyPeers = new Set<string>()
  private readonly consumed = new Map<string, number>()
  private readonly authorized

  constructor(private readonly ports: NearbyPorts) {
    this.authorized = nearbyAuthorization(ports)
    this.lanes = new NearbyLanes({
      account: ports.account,
      authorized: this.authorized,
      cloud: ports.cloud,
      signer: ports.signer,
      onChanged: () => this.emit(),
      onAccepted: ports.onAccepted,
      isContact: ports.isContact
    })
  }

  snapshot(): NearbySnapshot {
    return {
      revision: this.revision,
      state: this.state,
      expiresAt: this.visibility?.expiresAt ?? null,
      rows: this.state === 'visible' ? (this.visibility?.rows() ?? []) : [],
      requests: this.lanes.snapshot()
    }
  }

  private emit(): void {
    this.revision++
    this.ports.onChanged(this.snapshot())
    this.scheduleTick(false)
  }

  private ownInterfaces(): LanInterface[] {
    return this.ports.testInterfaces?.() ?? nearbyInterfaces()
  }

  accountChanged(): void {
    this.stopVisibility('off')
    this.lanes.clear()
    this.network = null
    this.emit()
  }

  private endHandshakes(): void {
    for (const socket of this.handshakes) {
      socket.stop()
    }
  }

  private stopVisibility(state: NearbyState): void {
    const current = this.visibility
    this.visibility = null
    this.state = state
    current?.stop()
    this.endHandshakes()
  }

  async setVisible(visible: boolean): Promise<NearbyResult> {
    if (!visible) {
      this.stopVisibility('off')
      this.emit()
      return OK
    }
    if (this.visibility) {
      return this.state === 'visible' ? OK : UNAVAILABLE
    }
    const account = this.ports.account()
    const interfaces = this.ownInterfaces()
    if (!account || !interfaces.length) {
      this.state = 'unavailable'
      this.emit()
      return UNAVAILABLE
    }
    const now = nearbyTime()

    const window = new NearbyWindow(account, now + NEARBY_VISIBILITY_SECONDS, {
      onChanged: () => this.emit(),
      onError: (error) => this.startFailed(window, error),
      onConnect: (identity, socket) => {
        void this.incoming(window, identity, socket)
      },
      resolve: (id) => this.authorized(account, (auth) => this.ports.cloud.resolve(auth, id)),
      isContact: this.ports.isContact,
      loopback: !!this.ports.testInterfaces
    })
    this.visibility = window
    this.network = JSON.stringify(interfaces)
    this.state = 'starting'
    this.emit()
    try {
      const signer = await this.ports.signer()
      this.checkWindow(window)
      const identity = await issueNearbyIdentity(account, signer, (body) =>
        this.authorized(account, (auth) => this.ports.cloud.attest(auth, body))
      )
      await window.start(identity, interfaces)
      this.checkWindow(window)
      this.state = 'visible'
      this.emit()
      return OK
    } catch (error) {
      this.startFailed(window, error)
      return retryable(error) ? OFFLINE : UNAVAILABLE
    }
  }

  private startFailed(window: NearbyWindow, error: unknown): void {
    if (this.visibility === window) {
      this.stopVisibility(nearbyPermissionDenied(error) ? 'denied' : 'unavailable')
      this.emit()
    }
  }

  private checkWindow(window: NearbyWindow): void {
    if (
      this.visibility !== window ||
      window.account !== this.ports.account() ||
      window.expiresAt <= nearbyTime()
    ) {
      throw new Error('Nearby visibility ended')
    }
  }

  private peerBusy(accountId: string): boolean {
    return (
      this.busyPeers.has(accountId) ||
      this.lanes.hasPeer(accountId) ||
      this.ports.isContact(accountId)
    )
  }

  async request(id: string): Promise<NearbyResult> {
    const window = this.visibility
    const sighting = window?.sighting(id)
    if (
      this.state !== 'visible' ||
      !window?.identity ||
      !sighting?.peer ||
      sighting.expiresAt <= nearbyTime()
    ) {
      return EXPIRED
    }
    const peer = sighting.peer
    if (this.peerBusy(peer.person.id) || this.busyPeers.size + this.lanes.size >= MAX_PENDING) {
      return UNAVAILABLE
    }
    let socket: NearbySocket | undefined
    let exchange: NearbyExchange | undefined
    this.busyPeers.add(peer.person.id)
    try {
      socket = await connectNearbyPeer(sighting.observation, window.signal)
      this.handshakes.add(socket)
      this.checkWindow(window)
      exchange = await requestNearbyExchange(socket, window.identity, peer)
      if (!this.consume(exchange.transcript[0][1], exchange.transcript[0][2])) {
        throw new Error('Nearby request unavailable')
      }
      await this.register(window, exchange)
      return OK
    } catch (error) {
      socket?.stop()
      exchange?.frameKey.fill(0)
      if (nearbyPermissionDenied(error)) {
        this.startFailed(window, error)
      }
      return retryable(error) ? OFFLINE : UNAVAILABLE
    } finally {
      this.busyPeers.delete(peer.person.id)
      if (socket) {
        this.handshakes.delete(socket)
      }
    }
  }

  private consume(id: string, expiresAt: number): boolean {
    const now = nearbyTime()
    for (const [consumedId, expiration] of this.consumed) {
      if (expiration <= now) {
        this.consumed.delete(consumedId)
      }
    }
    if (this.consumed.has(id) || this.consumed.size >= MAX_RECENT_SESSIONS) {
      return false
    }
    this.consumed.set(id, expiresAt)
    return true
  }

  private async incoming(
    window: NearbyWindow,
    identity: NearbyIdentity,
    socket: NearbySocket
  ): Promise<void> {
    if (this.visibility !== window || this.handshakes.size + this.lanes.size >= MAX_PENDING) {
      socket.stop()
      return
    }
    this.handshakes.add(socket)
    let busyPeer: string | undefined
    let exchange: NearbyExchange | undefined
    try {
      exchange = await receiveNearbyExchange({
        socket,
        identity,
        resolve: (id) =>
          this.authorized(window.account, (auth) => this.ports.cloud.resolve(auth, id)),
        admit: (header, peer) => {
          if (
            this.visibility !== window ||
            this.peerBusy(peer.person.id) ||
            !this.consume(header.sessionId, header.expiresAt)
          ) {
            return false
          }
          busyPeer = peer.person.id
          this.busyPeers.add(busyPeer)
          return true
        }
      })
      await this.register(window, exchange)
    } catch {
      socket.stop()
      exchange?.frameKey.fill(0)
    } finally {
      this.handshakes.delete(socket)
      if (busyPeer) {
        this.busyPeers.delete(busyPeer)
      }
    }
  }

  private async register(window: NearbyWindow, exchange: NearbyExchange): Promise<void> {
    this.checkWindow(window)
    const { transcript, requestProof, receiptProof } = exchange
    await this.authorized(window.account, (auth) =>
      this.ports.cloud.register(auth, { transcript, requestProof, receiptProof })
    )
    this.checkWindow(window)
    this.lanes.add(window.account, exchange)
  }

  decide(id: string, decision: NearbyDecision): Promise<NearbyResult> {
    return this.lanes.decide(id, decision)
  }

  private scheduleTick(backOff: boolean): void {
    const deadline =
      this.visibility?.expiresAt ?? (this.lanes.empty && !this.handshakes.size ? null : Infinity)
    this.wake.schedule(deadline, backOff)
  }

  private tick(): void {
    const now = nearbyTime()
    const window = this.visibility
    let changed = false
    if (
      (window || this.lanes.size || this.handshakes.size) &&
      this.network !== JSON.stringify(this.ownInterfaces())
    ) {
      this.stopVisibility('off')
      this.lanes.expireAll()
      changed = true
    } else if (window?.expiresAt && window.expiresAt <= now) {
      this.stopVisibility('off')
      changed = true
    } else if (window) {
      changed = window.prune(now)
    }
    changed = this.lanes.tick(now) || changed
    if (changed) {
      this.emit()
    } else {
      this.scheduleTick(true)
    }
  }
}
