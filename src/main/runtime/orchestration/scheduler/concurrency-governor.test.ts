import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ResourceTelemetrySnapshot } from '../../../../shared/orchestration/resource-telemetry'
import { ConcurrencyGovernor, hostSlotBounds } from './concurrency-governor'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const config = { minSlots: 2, maxSlots: 8, adaptive: true }
function harness() {
  const governor = new ConcurrencyGovernor(config)
  const changed = vi.fn()
  let depth = 1
  governor.start(() => depth, changed)
  function tick(
    count: number,
    host: Partial<ResourceTelemetrySnapshot['host']> = {},
    power: Partial<ResourceTelemetrySnapshot['power']> = {},
    stale = false
  ) {
    for (let i = 0; i < count; i++) {
      governor.observe({
        v: 1,
        seq: i,
        sampledAtMs: Date.now(),
        stale,
        source: 'native',
        host: {
          cpuBusyPct: 40,
          foregroundHeadroomPct: 55,
          ramTotalMiB: 16384,
          ramUsedMiB: 8000,
          swapUsedMiB: 0,
          memoryPressure: 'normal',
          diskFreeGiB: 40,
          diskTotalGiB: 120,
          ...host
        },
        power: {
          thermal: 'nominal',
          source: 'ac',
          chargePct: 80,
          remainingMinutes: null,
          lowPowerMode: false,
          policyMode: 'ac-full',
          ...power
        }
      })
      vi.advanceTimersByTime(1000)
    }
    return governor.state.effectiveLimit
  }
  return {
    governor,
    tick,
    changed,
    setDepth: (n: number) => {
      depth = n
    }
  }
}

it('scales automatic bounds and honors a single-slot override', () => {
  expect(hostSlotBounds(12, 36864)).toEqual({ minSlots: 2, maxSlots: 9 })
  expect(hostSlotBounds(16, 8192).maxSlots).toBe(2)
  expect(hostSlotBounds(4, 8192, 1)).toEqual({ minSlots: 1, maxSlots: 1 })
  expect(() => new ConcurrencyGovernor({ ...config, minSlots: 9 })).toThrow(RangeError)
})

it('requires demand and continuous headroom, increasing once per window up to the maximum', () => {
  const { tick, setDepth, governor, changed } = harness()
  setDepth(0)
  expect(tick(20)).toBe(6)
  setDepth(1)
  expect(tick(12)).toBe(6)
  expect(governor.state.holdRemainingMs).toBe(1000)
  expect(tick(1)).toBe(7)
  expect(tick(12)).toBe(7)
  expect(tick(25)).toBe(8)
  expect(changed).toHaveBeenCalledTimes(2)
})

it('ignores spikes, stale readings and missing samples, then holds down steps through cooldown', () => {
  const { tick, governor } = harness()
  const hot = { cpuBusyPct: 97 }
  expect(tick(5, hot)).toBe(6)
  expect(tick(1, {}, { thermal: 'serious' }, true)).toBe(6)
  expect(tick(3, hot)).toBe(6)
  vi.advanceTimersByTime(5000)
  expect(governor.state.pressureState).toBe('unknown')
  expect(tick(5, hot)).toBe(6)
  expect(tick(1, hot)).toBe(5)
  expect(tick(9, hot)).toBe(5)
  expect(tick(1, hot)).toBe(4)
  expect(tick(1, { memoryPressure: 'critical' })).toBe(4)
  expect(tick(50, hot)).toBe(2)
})

it.each([
  { thermal: 'serious' as const },
  { thermal: 'critical' as const },
  { lowPowerMode: true }
])('limits urgent steps under %o', (power) => {
  const { tick } = harness()
  expect(tick(1, {}, power)).toBe(5)
  expect(tick(9, {}, power)).toBe(5)
  expect(tick(1, {}, power)).toBe(4)
})

it('responds to memory, free RAM and swap, and limits the battery reduction', () => {
  expect(harness().tick(1, { memoryPressure: 'critical' })).toBe(5)
  expect(harness().tick(1, { ramUsedMiB: 16200 })).toBe(5)
  expect(harness().tick(6, { swapUsedMiB: 3000, ramUsedMiB: 15000 })).toBe(5)
  expect(harness().tick(6, { memoryPressure: 'warning' })).toBe(5)
  expect(harness().tick(50, {}, { source: 'battery' })).toBe(4)
})

it('holds when power or temperature is uncertain and stops evaluating on disposal', () => {
  const { governor, tick, changed } = harness()
  expect(tick(15, {}, { thermal: 'unknown' })).toBe(6)
  expect(tick(15, {}, { source: 'unknown' })).toBe(6)
  governor.stop()
  expect(tick(25, { cpuBusyPct: 100 })).toBe(6)
  expect(changed).not.toHaveBeenCalled()
})

it('keeps the fixed limit without sampling queue depth or arming a timer', () => {
  const fixed = new ConcurrencyGovernor({ ...config, adaptive: false })
  const depth = vi.fn(() => 1)
  fixed.start(depth, vi.fn())
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(60000)
  expect(depth).not.toHaveBeenCalled()
  expect(fixed.state).toMatchObject({ policyMode: 'static', effectiveLimit: 8 })
})

it('retains pressure and cooldown across maximum edits and requires ordinary headroom to rise', () => {
  const { governor, tick } = harness()
  expect(tick(11, {}, { thermal: 'serious' })).toBe(4)
  governor.updateBounds({ minSlots: 2, maxSlots: 7 })
  expect(governor.state.effectiveLimit).toBe(4)
  governor.updateBounds({ minSlots: 2, maxSlots: 12 })
  expect(governor.state.pressureState).toBe('urgent')
  expect(tick(9, {}, { thermal: 'serious' })).toBe(4)
  expect(tick(1, {}, { thermal: 'serious' })).toBe(3)
  expect(tick(6)).toBe(3)
  governor.updateBounds({ minSlots: 2, maxSlots: 9 })
  expect(tick(6)).toBe(3)
  expect(tick(1)).toBe(4)
  governor.updateBounds({ minSlots: 2, maxSlots: 2 })
  expect(governor.state.effectiveLimit).toBe(2)
})

it('uses one clock value for observation and classification even across a millisecond boundary', () => {
  let now = 100
  const governor = new ConcurrencyGovernor(config)
  governor.start(
    (sampledAtMs) => {
      governor.observe({
        sampledAtMs,
        stale: false,
        host: {},
        power: { thermal: 'serious' }
      } as ResourceTelemetrySnapshot)
      return 1
    },
    () => {},
    () => now++
  )
  vi.advanceTimersByTime(1000)
  expect(now).toBe(101)
  expect(governor.state.effectiveLimit).toBe(5)
  governor.stop()
})

it('sleeps without telemetry and wakes on the next sample', () => {
  const { governor, tick } = harness()
  vi.advanceTimersByTime(60_000)
  expect(vi.getTimerCount()).toBe(0)
  expect(tick(1, {}, { thermal: 'serious' })).toBe(5)
  vi.advanceTimersByTime(5_000)
  expect(governor.state.pressureState).toBe('unknown')
  expect(vi.getTimerCount()).toBe(0)
})
