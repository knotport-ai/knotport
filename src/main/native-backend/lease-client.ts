import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { z } from 'zod'
import { openResourceSocket } from './resource-telemetry-socket'

const count = lazyZodSchema(() => z.number().int().nonnegative())
const Reservation = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    task: z.string(),
    owner: z.string(),
    resource: z.string(),
    kind: z.string(),
    slot: z.string(),
    pid: z.number().int().positive().nullable(),
    metadata: z.unknown()
  })
)
export type Reservation = z.infer<typeof Reservation>
const Lease = lazyZodSchema(() =>
  z.object({
    reservation: Reservation,
    generation: z.number().int().positive(),
    heartbeat: count,
    state: z.enum(['active', 'ambiguous', 'departed', 'released', 'expired'])
  })
)
export type Lease = z.infer<typeof Lease>
const Claim = lazyZodSchema(() =>
  z.object({
    generation: z.number().int().positive(),
    ledgerId: z.string(),
    cursor: count,
    resynced: z.boolean()
  })
)
export type Fence = { ledgerId: string; controller: string; generation: number }
const Boundary = lazyZodSchema(() =>
  z.object({
    ledgerId: z.string(),
    seq: count,
    active: count,
    ambiguous: count,
    departed: count
  })
)
const Row = lazyZodSchema(() => z.object({ lease: Lease }))
const Event = lazyZodSchema(() =>
  z.union([Row.extend({ seq: count }), z.object({ through: count })])
)
const Failure = lazyZodSchema(() => z.object({ error: z.string() }))
const Receipt = lazyZodSchema(() =>
  z.object({ seq: count, changed: count, next: z.string().nullable().optional() })
)

type Mutation =
  | { op: 'acquire_lease'; reservation: Reservation }
  | { op: 'renew_lease'; id: string; heartbeat: number }
  | { op: 'reconcile_leases'; after?: string }

type LeaseRequest =
  | { op: 'claim_controller'; controller: string }
  | { op: 'list_leases'; ids: string[] }
  | { op: 'checkpoint'; fence: Fence; seq: number; gap: boolean }
  | { op: 'mutate'; fence: Fence; mutation: Mutation }
  | { op: 'subscribe_events'; ledgerId: string; afterSeq: number }

export class LeaseError extends Error {}

/** Lease frames cannot be coalesced like sampled telemetry. */
export class LeaseClient {
  constructor(
    private readonly profile: string,
    private readonly signal: AbortSignal,
    private readonly open = openResourceSocket
  ) {}

  private async *frames(request: LeaseRequest, signal = this.signal): AsyncGenerator<unknown> {
    signal.throwIfAborted()
    const socket = await this.open(this.profile, signal)
    if (!socket) {
      throw new LeaseError('unavailable')
    }
    const abort = () => socket.destroy()
    signal.addEventListener('abort', abort, { once: true })
    const watchdog = setTimeout(() => socket.destroy(new LeaseError('stalled_peer')), 5000)
    try {
      signal.throwIfAborted()
      socket.write(`${JSON.stringify({ v: 1, capability: 'resourceLeases', request })}\n`)
      let partial = Buffer.alloc(0)
      for await (const chunk of socket) {
        if (!Buffer.isBuffer(chunk)) {
          throw new LeaseError('invalid_frame')
        }
        let start = 0
        while (start < chunk.length) {
          const end = chunk.indexOf(10, start)
          const part = chunk.subarray(start, end === -1 ? chunk.length : end)
          if (partial.length + part.length >= 256 * 1024) {
            throw new LeaseError('oversized_frame')
          }
          partial = Buffer.concat([partial, part])
          if (end === -1) {
            break
          }
          signal.throwIfAborted()
          const frame: unknown = JSON.parse(partial.toString('utf8'))
          partial = Buffer.alloc(0)
          start = end + 1
          watchdog.refresh()
          const failure = Failure.safeParse(frame)
          if (failure.success) {
            throw new LeaseError(failure.data.error)
          }
          yield frame
        }
      }
      throw new LeaseError('disconnected')
    } finally {
      signal.removeEventListener('abort', abort)
      clearTimeout(watchdog)
      socket.destroy()
    }
  }

  async claim(controller: string) {
    for await (const frame of this.frames({ op: 'claim_controller', controller })) {
      return Claim.parse(frame)
    }
    throw new LeaseError('missing_claim')
  }

  /** Only fetch reservations in this sweep. The aggregate counts include all
   * other leases. Reject a torn multi-page snapshot before using any row. */
  async list(ids: string[], signal = this.signal) {
    const leases = new Map<string, Lease>()
    let boundary: z.infer<typeof Boundary> | undefined
    for (let i = 0; i < ids.length || i === 0; i += 64) {
      const page = ids.slice(i, i + 64)
      for await (const frame of this.frames({ op: 'list_leases', ids: page }, signal)) {
        const row = Row.safeParse(frame)
        if (row.success) {
          const id = row.data.lease.reservation.id
          if (!page.includes(id) || leases.has(id)) {
            throw new LeaseError('unexpected_lease')
          }
          leases.set(id, row.data.lease)
          continue
        }
        const current = Boundary.parse(frame)
        if (boundary && boundary.ledgerId !== current.ledgerId) {
          throw new LeaseError('ledger_changed')
        }
        if (boundary && boundary.seq !== current.seq) {
          throw new LeaseError('snapshot_changed')
        }
        boundary = current
        break
      }
    }
    if (!boundary) {
      throw new LeaseError('missing_snapshot')
    }
    return { ...boundary, leases }
  }

  async checkpoint(fence: Fence, seq: number, gap: boolean, signal = this.signal) {
    for await (const frame of this.frames({ op: 'checkpoint', fence, seq, gap }, signal)) {
      z.object({ seq: z.literal(seq) }).parse(frame)
      return
    }
    throw new LeaseError('missing_checkpoint')
  }

  async mutate(fence: Fence, mutation: Mutation, signal = this.signal) {
    for await (const frame of this.frames({ op: 'mutate', fence, mutation }, signal)) {
      return Receipt.parse(frame)
    }
    throw new LeaseError('missing_receipt')
  }

  async *events(ledgerId: string, afterSeq: number, signal = this.signal) {
    for await (const frame of this.frames({ op: 'subscribe_events', ledgerId, afterSeq }, signal)) {
      const event = Event.parse(frame)
      if ('seq' in event) {
        if (event.seq !== afterSeq + 1) {
          throw new LeaseError('sequence_gap')
        }
        afterSeq = event.seq
      } else if (event.through !== afterSeq) {
        throw new LeaseError('sequence_gap')
      }
      yield event
    }
  }
}
