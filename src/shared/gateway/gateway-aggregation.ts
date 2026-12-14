import type { GatewayAccountDirectory } from './gateway-account-v1'
import type { GatewayProbe } from './gateway-network-v1'
import type { GatewayCursor, GatewayEvent, GatewayRecord, GatewaySnapshot } from './gateway-v1'

export type GatewayAttentionDelivery = { eventId: string; freshUntil: number }

type Projection = {
  cursor: GatewayCursor
  authorityEpoch: number
  records: Map<string, GatewayRecord>
}

const recordKey = (kind: GatewayRecord['kind'], id: string) => `${kind}:${id}`
const keyFor = (record: GatewayRecord) =>
  recordKey(record.kind, record.kind === 'task' ? record.task.id : record.attention.id)

/** Client projections have a distinct cursor, reachability and authority for every installation. */
export class GatewayAggregation {
  private directory = new Map<string, GatewayAccountDirectory[number]>()
  private readonly probes = new Map<string, GatewayProbe>()
  private readonly projections = new Map<string, Projection>()
  private readonly presented = new Map<string, number>()
  private readonly revoked = new Set<string>()

  constructor(presented: readonly GatewayAttentionDelivery[] = []) {
    for (const entry of presented) {
      this.presented.set(entry.eventId, entry.freshUntil)
    }
  }

  updateDirectory(directory: GatewayAccountDirectory): void {
    this.directory = new Map(directory.map((row) => [row.gatewayId, row]))
    for (const [id, probe] of this.probes) {
      const row = this.directory.get(id)
      if (row && row.publicKey !== probe.alertSigningKey) {
        this.revoke(id)
      }
    }
  }

  /** Pass only a probe from an authenticated, explicitly paired gateway connection. */
  observeProbe(probe: GatewayProbe): boolean {
    const expected =
      this.directory.get(probe.gatewayId)?.publicKey ??
      this.probes.get(probe.gatewayId)?.alertSigningKey
    if (this.revoked.has(probe.gatewayId) || (expected && probe.alertSigningKey !== expected)) {
      return false
    }
    this.probes.set(probe.gatewayId, probe)
    return true
  }

  disconnect(gatewayId: string): void {
    const probe = this.probes.get(gatewayId)
    if (probe) {
      this.probes.set(gatewayId, { ...probe, leaseExpiresAt: 0 })
    }
  }

  revoke(gatewayId: string): void {
    this.revoked.add(gatewayId)
    this.directory.delete(gatewayId)
    this.probes.delete(gatewayId)
    this.projections.delete(gatewayId)
  }

  snapshot(snapshot: GatewaySnapshot): boolean {
    const source = snapshot.cursor.sourceGatewayId
    const probe = this.probes.get(source)
    const prior = this.projections.get(source)
    if (
      !probe ||
      probe.authorityEpoch !== snapshot.authorityEpoch ||
      (prior?.authorityEpoch === snapshot.authorityEpoch &&
        prior.cursor.sequence > snapshot.cursor.sequence)
    ) {
      return false
    }
    this.projections.set(source, {
      cursor: snapshot.cursor,
      authorityEpoch: snapshot.authorityEpoch,
      records: new Map(snapshot.records.map((record) => [keyFor(record), record]))
    })
    return true
  }

  apply(
    event: GatewayEvent
  ):
    | { status: 'applied' | 'duplicate' | 'snapshot-required' }
    | { status: 'replay-required'; after: GatewayCursor } {
    const source = this.projections.get(event.sourceGatewayId)
    if (!source || source.authorityEpoch !== event.authorityEpoch) {
      return { status: 'snapshot-required' }
    }
    if (event.sequence <= source.cursor.sequence) {
      return { status: 'duplicate' }
    }
    if (event.sequence !== source.cursor.sequence + 1) {
      return { status: 'replay-required', after: source.cursor }
    }
    const change = event.change
    if (change.type === 'upsert') {
      source.records.set(keyFor(change.record), change.record)
    } else if (change.type === 'remove') {
      source.records.delete(recordKey(change.kind, change.id))
    }
    source.cursor = {
      schemaVersion: event.schemaVersion,
      sourceGatewayId: event.sourceGatewayId,
      sequence: event.sequence
    }
    return { status: 'applied' }
  }

  list(now: number) {
    return [...new Set([...this.directory.keys(), ...this.probes.keys()])].map((gatewayId) => {
      const row = this.directory.get(gatewayId)
      const probe = this.probes.get(gatewayId)
      const projection = this.projections.get(gatewayId)
      return {
        gatewayId,
        kind: probe?.gatewayKind,
        forwardingGatewayId: probe?.forwardingGatewayId,
        displayName: probe?.displayName ?? row?.displayLabel,
        paired: !!probe,
        reachable: (probe?.leaseExpiresAt ?? 0) > now,
        routeId: row?.leaseUntil && row.leaseUntil > now && row.reachable ? row.routeId : null,
        cursor: projection?.cursor,
        records: [...(projection?.records.values() ?? [])]
      }
    })
  }

  /** Call for presentation candidates only, never for state replay. Persist the returned frontier. */
  present(alert: GatewayAttentionDelivery, now: number): boolean {
    if (alert.freshUntil <= now || this.presented.has(alert.eventId)) {
      return false
    }
    this.presented.set(alert.eventId, alert.freshUntil)
    return true
  }

  alertFrontier(now: number): GatewayAttentionDelivery[] {
    for (const [id, deadline] of this.presented) {
      if (deadline <= now) {
        this.presented.delete(id)
      }
    }
    return Array.from(this.presented, ([eventId, freshUntil]) => ({ eventId, freshUntil }))
  }
}
