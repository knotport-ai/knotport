import { describe, expect, it } from 'vitest'
import { WorkerAgentSlots } from './worker-agent-slots'

/** Open Dispatches per agent as the orchestration database lists them; every one reads as starting
 *  until `settle` (its brief handed over). */
function harness(cap: number) {
  const open = new Map<string, Map<string, boolean>>()
  const timers: (() => void)[] = []
  const slots = new WorkerAgentSlots({
    openWorkers: (agent) =>
      [...(open.get(agent) ?? new Map<string, boolean>())].map(([id, starting]) => ({
        id,
        starting
      })),
    cap: () => cap,
    setTimer: (run) => {
      timers.push(run)
      return { cancel: () => timers.splice(timers.indexOf(run), 1) }
    }
  })
  const admitted: string[] = []
  const place = (agent: string, id: string) => {
    const ids = open.get(agent) ?? new Map<string, boolean>()
    ids.set(id, true)
    open.set(agent, ids)
  }
  const gate = (agent: string, id: string, signal = new AbortController().signal) => {
    if (slots.tryAdmit(agent, id)) {
      admitted.push(id)
      return
    }
    void slots.wait(agent, id, signal).then(
      () => admitted.push(id),
      () => undefined
    )
  }
  const start = (agent: string, id: string, signal?: AbortSignal) => {
    place(agent, id)
    gate(agent, id, signal)
  }
  const settle = (agent: string, id: string) => open.get(agent)?.set(id, false)
  const end = async (agent: string, id: string) => {
    open.get(agent)?.delete(id)
    timers.shift()?.()
    await Promise.resolve()
  }
  // worker-stop settles the Dispatch, then cancels its wait.
  const stop = (agent: string, id: string, controller: AbortController) => {
    open.get(agent)?.delete(id)
    controller.abort()
  }
  return { slots, place, gate, start, settle, end, stop, admitted, timers }
}

describe('WorkerAgentSlots', () => {
  it('runs at most the cap per agent and starts the rest in order as workers end', async () => {
    const { start, end, admitted, slots } = harness(3)
    for (const id of ['a1', 'a2', 'a3', 'a4', 'a5']) {
      start('antigravity', id)
    }
    start('codex', 'c1')
    await Promise.resolve()
    expect(admitted).toEqual(['a1', 'a2', 'a3', 'c1'])
    expect(slots.position('antigravity', 'a5')).toBe(2)

    await end('antigravity', 'a2')
    expect(admitted).toEqual(['a1', 'a2', 'a3', 'c1', 'a4'])
    await end('antigravity', 'a1')
    expect(admitted).toEqual(['a1', 'a2', 'a3', 'c1', 'a4', 'a5'])
  })

  it('lets the first of two racing starts through and queues the second', async () => {
    const { place, gate, admitted, slots } = harness(1)
    // Both Dispatches exist before either reaches the gate.
    place('antigravity', 'r1')
    place('antigravity', 'r2')
    gate('antigravity', 'r1')
    gate('antigravity', 'r2')
    await Promise.resolve()
    expect(admitted).toEqual(['r1'])
    expect(slots.position('antigravity', 'r2')).toBe(1)
  })

  it('counts workers already running from before, and never lets a new start jump the line', async () => {
    const { place, settle, start, end, admitted } = harness(1)
    place('codex', 'old')
    settle('codex', 'old')
    start('codex', 'c1')
    start('codex', 'c2')
    await Promise.resolve()
    expect(admitted).toEqual([])
    await end('codex', 'old')
    start('codex', 'c3')
    await Promise.resolve()
    expect(admitted).toEqual(['c1'])
  })

  it('drops a stopped start from the line and stops polling once nobody waits', async () => {
    const { start, end, stop, admitted, timers } = harness(1)
    const controller = new AbortController()
    start('claude', 'k1')
    start('claude', 'k2', controller.signal)
    start('claude', 'k3')
    stop('claude', 'k2', controller)
    await end('claude', 'k1')
    expect(admitted).toEqual(['k1', 'k3'])
    expect(timers).toHaveLength(0)
  })
})
