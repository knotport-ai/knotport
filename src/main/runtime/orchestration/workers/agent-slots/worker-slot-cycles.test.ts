import { expect, it } from 'vitest'
import { WorkerAgentSlots, type OpenAgentWorker } from './worker-agent-slots'

function fixture(hostCap: number, heavy = false) {
  const rows: OpenAgentWorker[] = [
    { id: 'a', agent: 'a', starting: false, heavy },
    { id: 'b', agent: 'b', starting: false }
  ]
  const slots = new WorkerAgentSlots({
    openWorkers: async () => rows.slice(),
    cap: () => 1,
    hostCap: () => hostCap,
    setTimer: () => ({ cancel: () => {} })
  })
  const helper = (parent: string, agent: string, heavy = false) => {
    const id = `child-${parent}`
    rows.push({ id, parent, agent, starting: true, heavy })
    return slots.wait(agent, id, new AbortController().signal)
  }
  return { slots, helper, rows }
}
it.each([true, false])(
  'rejects only the closing edge of a mixed or swapped account cycle, heavy=%s',
  async (heavy) => {
    const { slots, helper, rows } = fixture(4, heavy)
    const first = helper('a', 'b')
    const closed = helper('b', heavy ? 'c' : 'a', heavy)
    await expect(closed).rejects.toMatchObject({ code: 'worker_capacity_dependency' })
    expect(slots.queueDepth).toBe(1)
    rows.splice(1, 1)
    slots.pump()
    await first
    expect(slots.running('b')).toBe(1)
  }
)
it('waits for an unrelated occupant to release the second host slot', async () => {
  const { slots, helper, rows } = fixture(2)
  const waiting = helper('a', 'c')
  await slots.refresh()
  expect(slots.queueDepth).toBe(1)
  rows.splice(1, 1)
  slots.pump()
  await waiting
  expect(slots.running('c')).toBe(1)
})
it('waits for an unrelated occupant of a shared account', async () => {
  const { slots, helper, rows } = fixture(4)
  const waiting = helper('a', 'b')
  await slots.refresh()
  expect(slots.queueDepth).toBe(1)
  rows.splice(1, 1)
  slots.pump()
  await waiting
})
