import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import type { LeaseHealth } from '../../shared/orchestration/resource-telemetry'
import { LeaseError, type Fence, type LeaseClient, type Reservation } from './lease-client'

type Client = Pick<LeaseClient, 'claim' | 'list' | 'checkpoint' | 'events' | 'mutate'>
type Snapshot = Awaited<ReturnType<Client['list']>>

export function discrepancies(expected: Reservation[], snapshot: Snapshot) {
  const { active, ambiguous, departed, leases } = snapshot
  let orphaned = active + ambiguous
  let missing = 0
  let mismatched = 0
  for (const wanted of expected) {
    const observed = leases.get(wanted.id)
    if (!observed || (observed.state !== 'active' && observed.state !== 'ambiguous')) {
      missing++
      continue
    }
    orphaned--
    if (!isDeepStrictEqual(wanted, observed.reservation)) {
      mismatched++
    }
  }
  return { active, ambiguous, departed, orphaned, missing, mismatched }
}

/** The scheduler remains authoritative. A missing dispatch is evidence to report,
 * never permission to release a slot, terminate a process or remove a worktree. */
export class ShadowSupervisor {
  private readonly controller = randomUUID()
  private heartbeat = 0
  health: LeaseHealth = {
    active: 0,
    ambiguous: 0,
    departed: 0,
    orphaned: 0,
    missing: 0,
    mismatched: 0,
    cursor: 0,
    connection: 'connecting',
    resynced: false
  }

  constructor(
    private readonly reservations: (signal: AbortSignal) => Promise<Reservation[]>,
    private readonly client: Client
  ) {}

  private async snapshot(fence: Fence, ids: string[], signal: AbortSignal) {
    const snapshot = await this.client.list(ids, signal)
    if (snapshot.ledgerId !== fence.ledgerId) {
      throw new LeaseError('ledger_changed')
    }
    return snapshot
  }

  private async reconcile(fence: Fence, signal: AbortSignal) {
    const expected = await this.reservations(signal)
    signal.throwIfAborted()
    const ids = expected.map((r) => r.id)
    let after: string | undefined
    do {
      signal.throwIfAborted()
      const receipt = await this.client.mutate(fence, { op: 'reconcile_leases', after }, signal)
      after = receipt.next ?? undefined
    } while (after)
    const view = await this.snapshot(fence, ids, signal)
    const heartbeat = ++this.heartbeat
    let refresh = false
    for (const reservation of expected) {
      signal.throwIfAborted()
      const prior = view.leases.get(reservation.id)
      if (
        prior &&
        (!isDeepStrictEqual(reservation, prior.reservation) ||
          !['active', 'ambiguous'].includes(prior.state))
      ) {
        continue
      }
      try {
        if (prior?.generation === fence.generation) {
          await this.client.mutate(
            fence,
            { op: 'renew_lease', id: reservation.id, heartbeat },
            signal
          )
        } else {
          await this.client.mutate(fence, { op: 'acquire_lease', reservation }, signal)
          refresh = true
        }
      } catch (error) {
        if (!(error instanceof LeaseError && error.message === 'lease_conflict')) {
          throw error
        }
        refresh = true
      }
    }
    const current = refresh ? await this.snapshot(fence, ids, signal) : view
    signal.throwIfAborted()
    this.health = { ...this.health, ...discrepancies(expected, current) }
  }

  private async follow(parent: AbortSignal) {
    const {
      ledgerId,
      generation,
      cursor: resume,
      resynced
    } = await this.client.claim(this.controller)
    const fence = { ledgerId, generation, controller: this.controller }
    const initial = await this.snapshot(fence, [], parent)
    let cursor = resume
    this.health = {
      connection: 'replaying',
      cursor,
      resynced,
      active: initial.active,
      ambiguous: initial.ambiguous,
      departed: initial.departed,
      missing: 0,
      orphaned: 0,
      mismatched: 0
    }

    // An attempt owns its sweep, event socket and receipt sockets together.
    // Coalesce ticks while the worker is busy without ever awaiting it in the parser.
    const attempt = new AbortController()
    const signal = AbortSignal.any([parent, attempt.signal])
    let pending = false
    let job: Promise<void> | undefined
    let next = 0
    const tick = () => {
      pending = true
      if (job) {
        return
      }
      const sweep = async () => {
        while (pending && !signal.aborted) {
          pending = false
          await this.reconcile(fence, signal)
        }
      }
      job = sweep()
        .catch((error) => attempt.abort(error))
        .finally(() => {
          job = undefined
        })
    }
    try {
      for await (const frame of this.client.events(ledgerId, cursor, signal)) {
        signal.throwIfAborted()
        if ('seq' in frame) {
          cursor = frame.seq
          if (cursor - this.health.cursor < 64) {
            continue
          }
        } else if (cursor < initial.seq) {
          throw new LeaseError('incomplete_replay')
        }
        if (cursor !== this.health.cursor) {
          await this.client.checkpoint(fence, cursor, false, signal)
          this.health = { ...this.health, cursor }
        }
        if ('through' in frame) {
          if (this.health.connection !== 'live') {
            this.health = { ...this.health, connection: 'live' }
          }
          if (Date.now() >= next) {
            next = Date.now() + 5000
            tick()
          }
        }
      }
      signal.throwIfAborted()
    } catch (error) {
      const reason = signal.aborted ? signal.reason : error
      attempt.abort(reason)
      if (
        !parent.aborted &&
        reason instanceof LeaseError &&
        reason.message === 'cursor_out_of_range'
      ) {
        const fresh = await this.snapshot(fence, [], parent)
        if (fresh.seq < cursor) {
          throw new LeaseError('invalid_boundary')
        }
        await this.client.checkpoint(fence, fresh.seq, true, parent)
        this.health = { ...this.health, cursor: fresh.seq, resynced: true }
      }
      throw reason
    } finally {
      attempt.abort()
      await job
    }
  }

  async run(signal: AbortSignal) {
    let backoff = 500
    while (!signal.aborted) {
      try {
        await this.follow(signal)
      } catch (error) {
        if (signal.aborted) {
          return
        }
        if (error instanceof LeaseError && error.message === 'stale_generation') {
          this.health = { ...this.health, connection: 'fenced' }
          return
        }
      }
      if (this.health.connection === 'live') {
        backoff = 500
      }
      this.health = { ...this.health, connection: 'reconnecting' }
      await delay(backoff, undefined, { signal, ref: false }).catch(() => undefined)
      backoff = Math.min(10000, backoff * 2)
    }
  }
}
