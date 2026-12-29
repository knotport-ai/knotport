import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  WorkerAgentSlots,
  PoolClosed,
  WORKER_AGENT_SLOT_POLL_MS,
  type OpenAgentWorker
} from './worker-agent-slots'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
function pool(host = 4, account = 3, held: () => boolean = () => false) {
  const open = new Map<string, OpenAgentWorker>()
  const read = vi.fn(async () => [...open.values()])
  const slots = new WorkerAgentSlots({
    openWorkers: read,
    hostCap: () => host,
    cap: () => account,
    held,
    setTimer: (run, ms) => {
      const timer = setTimeout(run, ms)
      return { cancel: () => clearTimeout(timer) }
    }
  })
  const admitted: string[] = []
  const start = (
    id: string,
    agent: string,
    extra: Partial<OpenAgentWorker> = {},
    signal = new AbortController().signal
  ) => {
    open.set(id, { id, agent, starting: true, ...extra })
    return slots.wait(agent, id, signal).then(() => {
      admitted.push(id)
    })
  }
  const end = async (id: string) => {
    open.delete(id)
    slots.pump()
    await vi.advanceTimersByTimeAsync(0)
  }
  return { open, slots, start, admitted, read, end }
}

it('counts prior workers and reserves racing starts in account order', async () => {
  const { open, start, slots, end, admitted } = pool(4, 1)
  open.set('prior', { agent: 'a', id: 'prior', starting: false })
  const waiting = [start('first', 'a'), start('second', 'a')]
  await start('other', 'b')
  expect(slots.position('a', 'second')).toBe(2)
  await end('prior')
  expect(admitted).toEqual(['other', 'first'])
  await end('first')
  await Promise.all(waiting)
  expect(slots.queueDepth).toBe(0)
})

it('keeps starts queued while an update may exit, then admits them', async () => {
  let held = true
  const { start, slots, admitted } = pool(1, 3, () => held)
  const parent = start('parent', 'a')
  await vi.advanceTimersByTimeAsync(WORKER_AGENT_SLOT_POLL_MS * 3)
  expect(admitted).toEqual([])
  expect(slots.queueDepth).toBe(1)
  held = false
  await vi.advanceTimersByTimeAsync(WORKER_AGENT_SLOT_POLL_MS)
  await parent
  expect(admitted).toEqual(['parent'])
})

it.each([
  { host: 1, heavy: false, account: 3 },
  { host: 4, heavy: true, account: 3 },
  { host: 4, heavy: false, account: 1 }
])('refuses a helper blocked by ancestor capacity %o', async ({ host, heavy, account }) => {
  const { start, slots } = pool(host, account)
  await start('parent', 'a', { heavy })
  await expect(
    start('helper', account === 1 ? 'a' : 'b', { heavy, parent: 'parent' })
  ).rejects.toMatchObject({ code: 'worker_capacity_dependency' })
  expect(slots.queueDepth).toBe(0)
})

it('detects multiple parents occupying the host and indirect dependencies', async () => {
  const { start, end } = pool(2)
  await Promise.all([start('a', 'first'), start('b', 'second')])
  const first = start('helper-a', 'other', { parent: 'a' })
  await expect(start('helper-b', 'other', { parent: 'b' })).rejects.toMatchObject({
    code: 'worker_capacity_dependency'
  })
  await end('b')
  await first
  const nested = pool()
  await nested.start('root', 'a', { heavy: true })
  await nested.start('mid', 'b', { parent: 'root' })
  await expect(nested.start('leaf', 'c', { parent: 'mid', heavy: true })).rejects.toMatchObject({
    code: 'worker_capacity_dependency'
  })
})

it('lets light work pass blocked heavy work on the same account', async () => {
  const { start, admitted, end } = pool()
  await start('build', 'a', { heavy: true })
  const waiting = start('verify', 'b', { heavy: true })
  await start('light', 'b')
  expect(admitted).toEqual(['build', 'light'])
  await end('build')
  await waiting
})

it.each([true, false])(
  'fresh arrivals cannot steal a released slot before polling, heavy=%s',
  async (heavy) => {
    const { start, open, admitted, slots } = pool(heavy ? 4 : 1)
    await start('first', 'a', { heavy })
    const waiting = start('old', 'b', { heavy })
    await vi.advanceTimersByTimeAsync(0)
    open.delete('first')
    const later = Array.from({ length: 30 }, (_, i) =>
      start(`new${i}`, 'c', { heavy }).catch(() => {})
    )
    await waiting
    expect(admitted).toEqual(['first', 'old'])
    slots.dispose()
    await Promise.all(later)
  }
)

it('cleans up aborted requests and does not retain the last poll', async () => {
  const { start, slots } = pool(1)
  await start('active', 'a')
  const controller = new AbortController()
  const waiting = start('waiting', 'b', {}, controller.signal)
  await vi.advanceTimersByTimeAsync(0)
  controller.abort()
  await expect(waiting).rejects.toThrow()
  expect(slots.queueDepth).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['initial', 'pump', 'poll'])(
  'fails closed on %s reads and recovers for later requests',
  async (phase) => {
    const { read, start, slots, open } = pool(1)
    if (phase !== 'initial') {
      await start('active', 'a')
    }
    if (phase === 'initial') {
      read.mockRejectedValueOnce(new Error('busy'))
    }
    const failed = expect(start('waiting', 'b')).rejects.toMatchObject({
      code: 'worker_capacity_unavailable'
    })
    await vi.advanceTimersByTimeAsync(0)
    if (phase !== 'initial') {
      read.mockRejectedValueOnce(new Error('busy'))
      if (phase === 'pump') {
        slots.pump()
      }
      await vi.advanceTimersByTimeAsync(WORKER_AGENT_SLOT_POLL_MS)
    }
    await failed
    expect(slots.queueDepth).toBe(0)
    open.clear()
    await start('recovered', 'a')
  }
)

it('disposes queued promises, listeners, reservations and timers without reentry', async () => {
  const { start, slots, read } = pool(1)
  await start('a', 'a')
  const controllers = [new AbortController(), new AbortController()]
  const waits = controllers.map((c, i) => start(String(i), 'b', {}, c.signal))
  await vi.advanceTimersByTimeAsync(0)
  const calls = read.mock.calls.length
  slots.dispose()
  for (const wait of waits) {
    await expect(wait).rejects.toBeInstanceOf(PoolClosed)
  }
  for (const c of controllers) {
    expect(getEventListeners(c.signal, 'abort')).toHaveLength(0)
    c.abort()
  }
  await expect(start('late', 'a')).rejects.toBeInstanceOf(PoolClosed)
  await vi.advanceTimersByTimeAsync(60000)
  expect(read).toHaveBeenCalledTimes(calls)
  expect(slots.running('a')).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})
