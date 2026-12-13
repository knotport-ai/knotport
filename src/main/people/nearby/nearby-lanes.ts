import type {
  NearbyDecision,
  NearbyRequest,
  NearbyResult,
  NearbyStatus
} from '../../../shared/conversations/nearby-people'
import type { SyncAuth } from '../people-sync-client'
import type { NearbyCloud } from './nearby-cloud'
import { EXPIRED, OK, UNAVAILABLE, retryable } from './nearby-errors'
import { nearbySideMayDecide, type NearbyExchange, type NearbySigner } from './nearby-exchange'
import { nearbyTime, openNearbyFrame, sealNearbyFrame, verifyNearbyProof } from './nearby-protocol'

const RETRY_AFTER_SECONDS = 3
const TERMINAL_SECONDS = 30

type Lane = {
  exchange: NearbyExchange
  view: NearbyRequest
  account: string
  matchProof?: string
  peerMatchProof?: string
  deciding: boolean
  finalizing: boolean
  retryAt: number
}

type TerminalStatus = Extract<
  NearbyStatus,
  'accepted' | 'declined' | 'cancelled' | 'expired' | 'mismatch'
>
type Ending = NonNullable<NearbyRequest['endedBy']>

type LanePorts = {
  account: () => string | null
  authorized: <T>(account: string, call: (auth: SyncAuth) => Promise<T>) => Promise<T>
  cloud: NearbyCloud
  signer: () => Promise<{ publicKey: string; sign: NearbySigner }>
  onChanged: () => void
  onAccepted: () => void
  isContact: (accountId: string) => boolean
}

function endStatus(decision: Exclude<NearbyDecision, 'match'>): TerminalStatus {
  return ({ decline: 'declined', cancel: 'cancelled', mismatch: 'mismatch' } as const)[decision]
}

export class NearbyLanes {
  private readonly active = new Map<string, Lane>()
  private readonly terminal = new Map<string, { view: NearbyRequest; forgetAt: number }>()

  constructor(private readonly ports: LanePorts) {}

  get size(): number {
    return this.active.size
  }

  get empty(): boolean {
    return !this.active.size && !this.terminal.size
  }

  snapshot(): NearbyRequest[] {
    return [
      ...Array.from(this.active.values(), ({ view }) => view),
      ...Array.from(this.terminal.values(), ({ view }) => view)
    ]
  }

  hasPeer(accountId: string): boolean {
    return [...this.active.values()].some(({ view }) => view.person.id === accountId)
  }

  expireAll(): void {
    for (const lane of this.active.values()) {
      this.endLane(lane, 'expired', 'system')
    }
  }

  clear(): void {
    for (const { exchange } of this.active.values()) {
      exchange.socket.stop()
      exchange.frameKey.fill(0)
    }
    this.active.clear()
    this.terminal.clear()
  }

  add(account: string, exchange: NearbyExchange): void {
    const { transcript, direction, code, peer } = exchange
    const [, id, expiresAt] = transcript[0]
    if (this.active.has(id) || expiresAt <= nearbyTime()) {
      throw new Error('Nearby request unavailable')
    }
    const lane: Lane = {
      account,
      exchange,
      view: {
        id,
        person: peer.person,
        direction,
        status: 'compare',
        code,
        expiresAt,
        endedBy: null
      },
      deciding: false,
      finalizing: false,
      retryAt: 0
    }
    this.active.set(id, lane)
    this.ports.onChanged()
    void this.readDecisions(lane)
  }

  tick(now: number): boolean {
    let changed = false
    for (const lane of this.active.values()) {
      if (lane.matchProof && this.ports.isContact(lane.view.person.id)) {
        this.endLane(lane, 'accepted', 'system')
      } else if (lane.view.expiresAt <= now) {
        this.endLane(lane, 'expired', 'system')
      } else if (lane.retryAt <= now) {
        void this.finalize(lane)
      }
    }
    for (const [id, entry] of this.terminal) {
      if (entry.forgetAt <= now) {
        this.terminal.delete(id)
        changed = true
      }
    }
    return changed
  }

  private async readDecisions(lane: Lane): Promise<void> {
    const { exchange, view } = lane
    const peerDirection = view.direction === 'outgoing' ? 'incoming' : 'outgoing'
    try {
      while (
        this.active.get(view.id) === lane &&
        !lane.peerMatchProof &&
        view.expiresAt > nearbyTime()
      ) {
        const message = await exchange.socket.read((view.expiresAt - nearbyTime()) * 1000)
        if (view.expiresAt <= nearbyTime()) {
          return
        }
        const frame = openNearbyFrame(exchange.frameKey, message)
        if (
          frame[0] !== 'decision' ||
          !nearbySideMayDecide(peerDirection, frame[1]) ||
          !verifyNearbyProof(
            exchange.peer.participant,
            ['decision', exchange.transcript, frame[1]],
            frame[2]
          )
        ) {
          break
        }
        if (frame[1] === 'match') {
          lane.peerMatchProof = frame[2]
          void this.finalize(lane)
        } else {
          this.endLane(lane, endStatus(frame[1]), 'peer')
          return
        }
      }
    } catch {
      // A locally confirmed lane can still converge through the server until expiry.
    }
  }

  async decide(id: string, decision: NearbyDecision): Promise<NearbyResult> {
    const lane = this.active.get(id)
    if (!lane || lane.view.expiresAt <= nearbyTime()) {
      return EXPIRED
    }
    if (
      lane.deciding ||
      lane.matchProof ||
      !nearbySideMayDecide(lane.view.direction, decision) ||
      lane.account !== this.ports.account()
    ) {
      return UNAVAILABLE
    }
    lane.deciding = true
    const { exchange } = lane
    try {
      const signer = await this.ports.signer()
      if (this.active.get(id) !== lane || lane.view.expiresAt <= nearbyTime()) {
        return EXPIRED
      }
      const own = exchange.transcript[0][lane.view.direction === 'outgoing' ? 3 : 4]
      if (signer.publicKey !== own[3]) {
        return UNAVAILABLE
      }
      const proof = signer.sign(['decision', exchange.transcript, decision])
      await exchange.socket
        .send(sealNearbyFrame(exchange.frameKey, ['decision', decision, proof]))
        .catch(() => {})
      if (this.active.get(id) !== lane) {
        return EXPIRED
      }
      if (decision === 'match') {
        lane.matchProof = proof
        this.setLaneStatus(lane, 'waiting-peer')
        void this.finalize(lane)
      } else {
        this.endLane(lane, endStatus(decision), 'self')
        void this.ports
          .authorized(lane.account, (auth) =>
            this.ports.cloud.close(auth, id, { transcript: exchange.transcript, decision, proof })
          )
          .catch(() => {})
      }
      return OK
    } catch {
      return UNAVAILABLE
    } finally {
      lane.deciding = false
    }
  }

  private setLaneStatus(lane: Lane, status: NearbyStatus): void {
    if (lane.view.status !== status) {
      lane.view = { ...lane.view, status }
      this.ports.onChanged()
    }
  }

  private async finalize(lane: Lane): Promise<void> {
    if (
      lane.finalizing ||
      !lane.matchProof ||
      !lane.peerMatchProof ||
      this.active.get(lane.view.id) !== lane ||
      lane.view.expiresAt <= nearbyTime()
    ) {
      return
    }
    lane.finalizing = true
    const [initiatorProof, responderProof] =
      lane.view.direction === 'outgoing'
        ? [lane.matchProof, lane.peerMatchProof]
        : [lane.peerMatchProof, lane.matchProof]
    try {
      await this.ports.authorized(lane.account, (auth) =>
        this.ports.cloud.finalize(auth, lane.view.id, {
          transcript: lane.exchange.transcript,
          initiatorProof,
          responderProof
        })
      )
      this.endLane(lane, 'accepted', 'system')
      this.ports.onAccepted()
    } catch (error) {
      if (this.active.get(lane.view.id) !== lane) {
        return
      }
      if (retryable(error)) {
        lane.retryAt = nearbyTime() + RETRY_AFTER_SECONDS
        this.setLaneStatus(lane, 'waiting-connection')
      } else {
        this.endLane(lane, 'expired', 'system')
      }
    } finally {
      lane.finalizing = false
    }
  }

  private endLane(lane: Lane, status: TerminalStatus, endedBy: Ending): void {
    if (this.active.get(lane.view.id) !== lane) {
      return
    }
    this.active.delete(lane.view.id)
    lane.exchange.socket.close()
    lane.exchange.frameKey.fill(0)
    this.terminal.set(lane.view.id, {
      view: { ...lane.view, status, endedBy },
      forgetAt: nearbyTime() + TERMINAL_SECONDS
    })
    this.ports.onChanged()
  }
}
