import { expect, it, vi } from 'vitest'
import { WorkerAgentSlots, type OpenAgentWorker } from './worker-agent-slots'

it('admits the covered oldest eligible waiter during 50 consecutive mid-read arrivals', async () => {
  const open: OpenAgentWorker[] = []
  let reads = 0
  const admissions: number[] = []
  const waits: Promise<void>[] = []
  const slots = new WorkerAgentSlots({
    openWorkers: async () => {
      const rows = open.slice()
      await Promise.resolve()
      if (++reads <= 50) {
        enqueue(reads)
      }
      return rows
    },
    hostCap: () => 1,
    cap: () => 1,
    setTimer: () => ({ cancel: () => {} })
  })
  function enqueue(i: number) {
    const id = String(i)
    open.push({ id, agent: 'a', starting: true })
    slots.invalidate(id)
    waits.push(
      slots.wait('a', id, new AbortController().signal).then(
        () => {
          admissions.push(reads)
        },
        () => {}
      )
    )
  }
  enqueue(0)
  await vi.waitFor(() => expect(reads).toBeGreaterThan(50))
  expect(admissions).toEqual([1])
  expect(slots.queueDepth).toBe(50)
  slots.dispose()
  await Promise.all(waits)
})
it('bounds retries when a covered row keeps changing and never admits an unstable start', async () => {
  const read = vi.fn(async () => {
    slots.invalidate('x')
    return [{ id: 'x', agent: 'a', starting: true }]
  })
  const slots: WorkerAgentSlots = new WorkerAgentSlots({
    openWorkers: read,
    hostCap: () => 1,
    cap: () => 1,
    setTimer: () => ({ cancel: () => {} })
  })
  await expect(slots.wait('a', 'x', new AbortController().signal)).rejects.toMatchObject({
    code: 'worker_capacity_unavailable'
  })
  expect(slots.running('a')).toBe(0)
  expect(read.mock.calls.length).toBe(3)
  slots.dispose()
})
