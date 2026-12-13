import { randomBytes, randomUUID } from 'node:crypto'
import type { NearbyRow } from '../../../shared/conversations/nearby-people'
import type { ResolvedNearbyAttestation } from './nearby-cloud'
import {
  nearbyPermissionDenied,
  startNearbyDiscovery,
  type LanInterface,
  type NearbyObservation
} from './nearby-discovery'
import type { NearbyIdentity } from './nearby-exchange'
import { nearbyTime } from './nearby-protocol'
import { openNearbyListener, readNearbyAttestation, type NearbySocket } from './nearby-transport'

const MAX_OBSERVATIONS = 32
const MAX_RESOLUTIONS = 4

type Sighting = {
  observation: NearbyObservation
  id: string
  expiresAt: number
  resolveAfter: number
  peer?: ResolvedNearbyAttestation
}

type WindowPorts = {
  onChanged: () => void
  onError: (error: unknown) => void
  onConnect: (identity: NearbyIdentity, socket: NearbySocket) => void
  resolve: (id: string) => Promise<ResolvedNearbyAttestation>
  isContact: (accountId: string) => boolean
  loopback: boolean
}

export class NearbyWindow {
  private readonly controller = new AbortController()
  readonly signal = this.controller.signal
  identity?: NearbyIdentity
  private readonly sightings = new Map<string, Sighting>()
  private resolutions = 0

  constructor(
    readonly account: string,
    readonly expiresAt: number,
    private readonly ports: WindowPorts
  ) {}

  async start(identity: NearbyIdentity, interfaces: LanInterface[]): Promise<void> {
    if (this.signal.aborted) {
      identity.secretKey.fill(0)
      this.signal.throwIfAborted()
    }
    this.identity = identity
    await Promise.all(interfaces.map((lan) => this.openInterface(lan, identity)))
  }

  stop(): void {
    this.controller.abort()
    this.identity?.secretKey.fill(0)
    this.sightings.clear()
  }

  rows(): NearbyRow[] {
    const rows: NearbyRow[] = []
    const accounts = new Set<string>()
    for (const { id, peer } of this.sightings.values()) {
      const person = peer?.person
      if (person && !accounts.has(person.id) && !this.ports.isContact(person.id)) {
        accounts.add(person.id)
        rows.push({ id, person })
      }
    }
    return rows.sort((a, b) => a.person.name.localeCompare(b.person.name))
  }

  sighting(id: string): Sighting | undefined {
    return [...this.sightings.values()].find((item) => item.id === id)
  }

  prune(now: number): boolean {
    let changed = false
    for (const [id, sighting] of this.sightings) {
      if (sighting.expiresAt <= now || (sighting.peer && sighting.peer.expiresAt <= now)) {
        this.sightings.delete(id)
        changed = true
      }
    }
    return changed
  }

  private async openInterface(lan: LanInterface, identity: NearbyIdentity): Promise<void> {
    const instance = randomBytes(16).toString('hex')
    const { onError, onConnect, loopback } = this.ports
    const { port } = await openNearbyListener({
      lan,
      instance,
      attestationId: identity.attestation.participant[0],
      signal: this.signal,
      loopback,
      onError,
      onConnect: (socket) => onConnect(identity, socket)
    })
    await startNearbyDiscovery({
      lan,
      instance,
      port,
      signal: this.signal,
      loopback,
      onError,
      onObservation: (observation) => this.observe(observation)
    })
  }

  private observe(observation: NearbyObservation): void {
    if (this.signal.aborted) {
      return
    }
    const slot = `${observation.localAddress}/${observation.address}/${observation.instance}`
    const existing = this.sightings.get(slot)
    if (observation.ttl === 0) {
      if (existing && existing.observation.port === observation.port) {
        this.sightings.delete(slot)
        this.ports.onChanged()
      }
      return
    }
    if (
      existing
        ? existing.observation.port !== observation.port
        : this.sightings.size >= MAX_OBSERVATIONS
    ) {
      return
    }
    const now = nearbyTime()
    const sighting = existing ?? { id: randomUUID(), observation, expiresAt: 0, resolveAfter: 0 }
    sighting.expiresAt = now + observation.ttl
    this.sightings.set(slot, sighting)
    if (sighting.peer || sighting.resolveAfter > now || this.resolutions >= MAX_RESOLUTIONS) {
      return
    }
    sighting.resolveAfter = now + 10
    this.resolutions++
    void this.resolveSighting(slot, sighting).finally(() => this.resolutions--)
  }

  private async resolveSighting(slot: string, sighting: Sighting): Promise<void> {
    try {
      const id = await readNearbyAttestation(sighting.observation, this.signal)
      if (this.signal.aborted || id === this.identity?.attestation.participant[0]) {
        return
      }
      const peer = await this.ports.resolve(id)
      if (
        !this.signal.aborted &&
        this.sightings.get(slot) === sighting &&
        sighting.expiresAt > nearbyTime() &&
        peer.expiresAt > nearbyTime() &&
        peer.person.id !== this.account
      ) {
        sighting.peer = peer
        this.ports.onChanged()
      }
    } catch (error) {
      if (nearbyPermissionDenied(error)) {
        this.ports.onError(error)
      }
    }
  }
}
