import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createConnection, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { LeaseClient, type Lease, type Reservation } from './lease-client'
import { orchestrationShadowSupervisor } from './rust-backend-flags'
import { discrepancies, ShadowSupervisor } from './shadow-supervisor'

function reservation(id: string): Reservation {
  return {
    id,
    task: 'task',
    owner: id,
    resource: 'workspace',
    slot: id,
    kind: 'worker',
    pid: null,
    metadata: {}
  }
}
function lease(id: string, state: Lease['state']): Lease {
  return { reservation: reservation(id), state, generation: 1, heartbeat: 0 }
}

it('only enables observation and distinguishes missing, protected, mismatched and orphaned leases', () => {
  expect(orchestrationShadowSupervisor({})).toBe(true)
  expect(orchestrationShadowSupervisor({ KNOTPORT_ORCHESTRATION_SHADOW_SUPERVISOR: 'off' })).toBe(
    false
  )
  const observed = new Map([
    ['old', lease('old', 'ambiguous')],
    ['settled', lease('settled', 'released')],
    ['reused', lease('reused', 'departed')],
    ['live', lease('live', 'active')],
    ['uncertain', lease('uncertain', 'ambiguous')]
  ])
  expect(
    discrepancies(
      [reservation('missing'), reservation('uncertain'), { ...reservation('live'), pid: 5 }],
      { leases: observed, active: 1, ambiguous: 2, departed: 1, seq: 3, ledgerId: 'db' }
    )
  ).toEqual({ active: 1, ambiguous: 2, orphaned: 1, departed: 1, missing: 1, mismatched: 1 })
})

type Request = {
  ids: string[]
  seq: number
  gap: boolean
  fence: { ledgerId: string }
  op: string
  controller: string
  afterSeq: number
  mutation: { op: string }
}
async function endpoint(handle: (request: Request, socket: Socket) => void) {
  const profile = await mkdtemp('/tmp/lease-test-')
  const path = join(profile, 'r')
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', (data) => handle(JSON.parse(data.toString()).request, socket))
  })
  server.listen(path)
  await once(server, 'listening')
  const controller = new AbortController()
  const client = new LeaseClient(profile, controller.signal, async (_, signal) =>
    createConnection({ path, signal })
  )
  onTestFinished(async () => {
    controller.abort()
    server.close()
    await rm(profile, { recursive: true, force: true })
  })
  return { controller, profile, client }
}

function frames(...data: unknown[]) {
  return data.map((value) => `${JSON.stringify(value)}\n`).join('')
}

const claim = { generation: 1, ledgerId: 'db', cursor: 0, resynced: false }
const empty = { seq: 0, ledgerId: 'db', active: 0, ambiguous: 0, departed: 0 }

it('classifies agent-only metadata drift as a mismatch', () => {
  const observed = lease('a', 'active')
  expect(
    discrepancies([{ ...reservation('a'), metadata: { agent: 'different' } }], {
      ...empty,
      active: 1,
      leases: new Map([['a', observed]])
    })
  ).toMatchObject({ mismatched: 1, orphaned: 0, missing: 0 })
})

const unix = it.skipIf(process.platform === 'win32')
unix('replays bursts, resumes from the fenced checkpoint and stops on supersession', async () => {
  const seen: number[] = []
  const owners = new Set<string>()
  const row = lease('a', 'ambiguous')
  let cursor = 0
  let first: Socket | undefined
  const { controller, client } = await endpoint((request, socket) => {
    switch (request.op) {
      case 'claim_controller':
        owners.add(request.controller)
        socket.end(frames({ ...claim, cursor }))
        break
      case 'list_leases':
        if (request.ids.length) {
          socket.write(frames({ lease: row }))
        }
        socket.end(frames({ ...empty, seq: 2, ambiguous: 1 }))
        break
      case 'subscribe_events':
        seen.push(request.afterSeq)
        if (seen.length === 1) {
          first = socket
          const chunk = frames({ seq: 1, lease: row }, { seq: 2, lease: row }, { through: 2 })
          socket.write(chunk.slice(0, 9))
          socket.write(chunk.slice(9))
        } else {
          socket.write(frames({ seq: 3, lease: row }, { through: 3 }))
        }
        break
      case 'checkpoint':
        cursor = request.seq
        socket.end(frames({ seq: cursor }))
        break
      default:
        socket.end(
          frames(seen.length === 2 ? { error: 'stale_generation' } : { changed: 0, seq: 2 })
        )
    }
  })
  const supervisor = new ShadowSupervisor(async () => [reservation('a'), reservation('b')], client)
  const running = supervisor.run(controller.signal)
  await vi.waitFor(() =>
    expect(supervisor.health).toMatchObject({ cursor: 2, missing: 1, ambiguous: 1 })
  )
  first?.end()
  await running
  expect(supervisor.health).toMatchObject({ connection: 'fenced', cursor: 3 })
  expect(seen).toEqual([0, 2])
  expect(owners.size).toBe(1)
  expect(cursor).toBe(3)
})

unix('rejects skipped and repeated events before advancing a cursor', async () => {
  for (const seq of [2, 4]) {
    const { client } = await endpoint((_, socket) =>
      socket.end(frames({ seq, lease: lease('id', 'active') }))
    )
    await expect(client.events('db', 2).next()).rejects.toThrow('sequence_gap')
  }
})

unix(
  'recovers a live gap from a new boundary and preserves its warning on immediate restart',
  async () => {
    let stored = claim
    const writes: number[] = []
    const resumes: number[] = []
    const { client, controller } = await endpoint((request, socket) => {
      if (request.op === 'claim_controller') {
        socket.end(frames(stored))
      } else if (request.op === 'list_leases') {
        socket.end(frames({ ...empty, seq: resumes.length ? 8321 : 0 }))
      } else if (request.op === 'checkpoint') {
        writes.push(request.seq)
        stored = { ...stored, cursor: request.seq, resynced: request.gap }
        socket.end(frames({ seq: request.seq }))
      } else if (request.op === 'subscribe_events') {
        resumes.push(request.afterSeq)
        if (resumes.length === 1) {
          const burst = Array.from({ length: 128 }, (_, i) => ({
            seq: i + 1,
            lease: lease('a', 'active')
          }))
          socket.end(frames(...burst, { error: 'cursor_out_of_range' }))
        } else {
          socket.write(frames({ through: 8321 }))
        }
      } else {
        socket.end(frames({ changed: 0, seq: 8321 }))
      }
    })
    const first = new AbortController()
    const observing = new ShadowSupervisor(async () => [], client)
    const run = observing.run(first.signal)
    await vi.waitFor(() => expect(stored.resynced).toBe(true))
    first.abort()
    await run
    const restarted = new ShadowSupervisor(async () => [], client)
    const running = restarted.run(controller.signal)
    await vi.waitFor(() =>
      expect(restarted.health).toMatchObject({ connection: 'live', cursor: 8321, resynced: true })
    )
    controller.abort()
    await running
    expect(writes).toEqual([64, 128, 8321])
    expect(resumes).toEqual([0, 8321])
  }
)

unix('reclaims and rebuilds after a ledger change even when generations coincide', async () => {
  const ids: string[] = []
  let ledgerId = 'first'
  const { client, controller } = await endpoint((request, socket) => {
    if (request.op === 'claim_controller') {
      socket.end(frames({ ...claim, ledgerId }))
    } else if (request.op === 'list_leases') {
      socket.end(frames({ ...empty, ledgerId, departed: ledgerId === 'first' ? 8 : 0 }))
    } else if (request.op === 'subscribe_events') {
      socket.write(frames({ through: 0 }))
    } else {
      ids.push(request.fence.ledgerId)
      if (ledgerId === 'first') {
        ledgerId = 'replacement'
        socket.end(frames({ error: 'ledger_changed' }))
      } else {
        socket.end(frames({ changed: 0, seq: 0 }))
      }
    }
  })
  const supervisor = new ShadowSupervisor(async () => [], client)
  const running = supervisor.run(controller.signal)
  await vi.waitFor(() => expect(ids).toEqual(['first', 'replacement']), { timeout: 3000 })
  expect(supervisor.health.departed).toBe(0)
  controller.abort()
  await running
})

unix('refuses to combine matching rows from different page watermarks', async () => {
  let seq = 0
  const { client } = await endpoint((_, socket) => socket.end(frames({ ...empty, seq: seq++ })))
  await expect(client.list(Array.from({ length: 65 }, (_, i) => String(i)))).rejects.toThrow(
    'snapshot_changed'
  )
})

unix(
  'keeps draining during a sweep longer than five seconds and coalesces ticks',
  async () => {
    let connections = 0
    let writes = 0
    let sweeps = 0
    let active = 0
    let peak = 0
    let aborted = false
    const { controller, client } = await endpoint((request, socket) => {
      if (request.op === 'claim_controller') {
        socket.end(frames(claim))
      } else if (request.op === 'list_leases') {
        socket.end(frames(empty))
      } else if (request.op === 'subscribe_events') {
        connections++
        socket.write(frames({ through: 0 }))
        let seq = 0
        const timer = setInterval(() => {
          seq++
          socket.write(frames({ seq, lease: lease('a', 'active') }, { through: seq }))
        }, 300)
        socket.once('close', () => clearInterval(timer))
      } else if (request.op === 'checkpoint') {
        writes++
        socket.end(frames({ seq: request.seq }))
      } else {
        socket.end(frames({ changed: 0, seq: 0 }))
      }
    })
    const supervisor = new ShadowSupervisor(async (signal) => {
      peak = Math.max(peak, ++active)
      sweeps++
      try {
        await delay(5650, undefined, { signal })
      } finally {
        active--
        aborted = signal.aborted
      }
      return []
    }, client)
    const running = supervisor.run(controller.signal)
    await vi.waitFor(() => expect(sweeps).toBe(2), { timeout: 8500 })
    controller.abort()
    await running
    expect(writes).toBeGreaterThan(8)
    expect(peak).toBe(1)
    expect(connections).toBe(1)
    expect(aborted).toBe(true)
  },
  11000
)

unix(
  'times out a genuinely stalled peer even if partial bytes trickle in',
  async () => {
    const { client } = await endpoint((_, socket) => {
      const timer = setInterval(() => socket.write(' '), 250)
      socket.once('close', () => clearInterval(timer))
    })
    await expect(client.events('db', 0).next()).rejects.toThrow('stalled_peer')
  },
  8500
)
