import { afterEach, expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import { subscribeTelemetry, subscribeSchedule } from './schedule-feed'
import type { ResourceTelemetrySnapshot } from '../../../../../shared/orchestration/resource-telemetry'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
vi.mock('@/runtime/rpc/subscriptions/runtime-rpc-subscribe', () => ({
  subscribeRuntimeRpc: vi.fn()
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.useRealTimers()
})
const target = { kind: 'environment', environmentId: 'fixture' } as const
const sample: ResourceTelemetrySnapshot = {
  v: 1,
  seq: 5,
  sampledAtMs: 10,
  source: 'native',
  stale: false,
  host: {
    ramUsedMiB: 1000,
    ramTotalMiB: 2000,
    cpuBusyPct: 32,
    foregroundHeadroomPct: 50,
    memoryPressure: 'normal',
    swapUsedMiB: 0,
    diskFreeGiB: 90,
    diskTotalGiB: 100
  },
  power: {
    source: 'ac',
    chargePct: 100,
    remainingMinutes: null,
    lowPowerMode: false,
    thermal: 'nominal',
    policyMode: 'ac-full'
  }
}
it('routes telemetry to the owner, ignores older samples and uses only host memory after losing the helper', async () => {
  vi.useFakeTimers()
  const unsubscribe = vi.fn()
  const publish = vi.fn()
  vi.mocked(subscribeRuntimeRpc).mockResolvedValue({ unsubscribe })
  const backup = { ...sample, source: 'fallback' }
  vi.mocked(callRuntimeRpc).mockResolvedValue(backup)
  const close = subscribeTelemetry(target, publish)
  const [host, method, , events] = vi.mocked(subscribeRuntimeRpc).mock.calls[0]
  expect([host, method]).toEqual([target, 'orchestration.resourceTelemetrySubscribe'])
  events.onEvent({ snapshot: sample })
  events.onEvent({ ...sample, seq: 4 })
  expect(publish.mock.calls).toEqual([[sample]])
  expect(callRuntimeRpc).not.toHaveBeenCalled()
  events.onError(new Error('No helper'))
  await vi.advanceTimersByTimeAsync(1)
  expect(callRuntimeRpc).toHaveBeenCalledWith(target, 'orchestration.scheduleMemory', undefined, {
    background: true
  })
  expect(publish).toHaveBeenLastCalledWith(backup)
  close()
  expect(unsubscribe).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(10000)
  expect(callRuntimeRpc).toHaveBeenCalledOnce()
})
it('reopens at the last applied sequence on a gap and ignores delayed frames after cleanup', async () => {
  vi.useFakeTimers()
  const publish = vi.fn()
  vi.mocked(subscribeRuntimeRpc).mockResolvedValue({ unsubscribe: vi.fn() })
  const close = subscribeSchedule(target, [], publish)
  const events = vi.mocked(subscribeRuntimeRpc).mock.calls[0][3]
  const snapshot = {
    type: 'snapshot',
    stream: 'one',
    seq: 2,
    revision: 1,
    rows: [],
    active: 0,
    slots: [],
    quotas: [],
    pool: {
      id: 'test',
      host: 'local',
      capacity: 1,
      memoryMiB: 128,
      scratchMiB: 1,
      accountCap: 1,
      revision: 1
    }
  }
  events.onEvent(snapshot)
  expect(publish).toHaveBeenCalledWith(snapshot)
  events.onEvent({ ...snapshot, type: 'delta', seq: 4, base: 3, removed: [] })
  await vi.advanceTimersByTimeAsync(5000)
  expect(vi.mocked(subscribeRuntimeRpc).mock.calls[1][2]).toEqual({ cards: [], since: 2 })
  close()
  events.onEvent({ ...snapshot, seq: 5 })
  expect(publish.mock.calls).toEqual([[snapshot], []])
})

it('uses both worktree-scoped preload calls and fences a late snapshot behind a newer live sample', async () => {
  vi.useFakeTimers()
  const unsubscribe = vi.fn()
  const runtime = {
    resourceTelemetrySubscribe: vi.fn((callback: (value: unknown) => void) => {
      callback({ ok: true, result: sample })
      return Promise.resolve({ unsubscribe })
    }),
    resourceTelemetrySnapshot: vi.fn(async () => ({ ok: true, result: { ...sample, seq: 3 } }))
  }
  vi.stubGlobal('window', { api: { runtime } })
  const publish = vi.fn()
  const close = subscribeTelemetry({ kind: 'local' }, publish, 'fixture-tree')
  await vi.advanceTimersByTimeAsync(1)
  expect(runtime.resourceTelemetrySnapshot).toHaveBeenCalledWith({ worktreeId: 'fixture-tree' })
  expect(runtime.resourceTelemetrySubscribe).toHaveBeenCalledWith(expect.any(Function), {
    worktreeId: 'fixture-tree'
  })
  expect(subscribeRuntimeRpc).not.toHaveBeenCalled()
  expect(publish.mock.calls).toEqual([[sample]])
  close()
  expect(unsubscribe).toHaveBeenCalledOnce()
})
