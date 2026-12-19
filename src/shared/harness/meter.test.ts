import { describe, expect, it } from 'vitest'
import { NATIVE_RESOURCES_SNAPSHOT } from '../orchestration/resources-snapshot.fixture'
import {
  METER_CONTEXT_BAND_PCT,
  METER_ELAPSED_BUCKET_MS,
  METER_LINE_MAX_CHARS,
  meterChangeBucket,
  meterInputFromResources,
  meterPolicyHoldsStarts,
  renderMeterLine,
  UNKNOWN_METER_INPUT,
  withMeterLine,
  type MeterInput
} from './meter'

const MINUTE = 60_000

const base: MeterInput = {
  elapsedMs: 42 * MINUTE,
  turn: 17,
  context: { percent: 61, estimated: true },
  providers: [
    { name: 'codex', cooldown: { reason: 'quota', remainingMs: 9 * MINUTE } },
    { name: 'claude', cooldown: null }
  ],
  failoverFrom: null,
  host: { policyMode: 'ac-full', cpuBusyPct: 38, memoryPressure: 'normal' },
  slots: { active: 2, target: 3 },
  run: { active: 5, max: 8 }
}

describe('renderMeterLine', () => {
  it('renders every field in a fixed, machine-parsable order', () => {
    expect(renderMeterLine(base)).toBe(
      '[Knotport meter] elapsed 00:42 · turn 17 · context ~61% (est) · quota codex cooldown 9m / claude ok · host ac-full cpu 38% mem ok · slots 2/3 (run 5/8)'
    )
  })

  it('prints ? for every unknown field instead of dropping it', () => {
    expect(renderMeterLine(UNKNOWN_METER_INPUT)).toBe(
      '[Knotport meter] elapsed ? · turn ? · context ? · quota ? · host ? cpu ? mem ? · slots ?/? (run ?/?)'
    )
    const partial = renderMeterLine({
      ...base,
      turn: null,
      host: { policyMode: 'unknown', cpuBusyPct: null, memoryPressure: 'unknown' },
      run: null
    })
    expect(partial).toContain('turn ?')
    expect(partial).toContain('host ? cpu ? mem ?')
    expect(partial).toContain('slots 2/3 (run ?/?)')
  })

  it('marks context estimated from token totals, and only then', () => {
    expect(renderMeterLine(base)).toContain('context ~61% (est)')
    const reported = renderMeterLine({ ...base, context: { percent: 61.4, estimated: false } })
    expect(reported).toContain('context 61% ·')
    expect(reported).not.toContain('(est)')
  })

  it.each(['battery-low', 'sleep-paused'] as const)(
    'asks agents on %s hosts to hold new starts',
    (mode) => {
      const line = renderMeterLine({
        ...base,
        host: { policyMode: mode, cpuBusyPct: 10, memoryPressure: 'normal' }
      })
      expect(line).toContain(`host ${mode}: hold new starts ·`)
      expect(line).not.toContain('refused')
      expect(meterPolicyHoldsStarts(mode)).toBe(true)
    }
  )

  it('stays within 200 characters with a long provider list', () => {
    const providers = Array.from({ length: 40 }, (_, index) => ({
      name: `provider-with-a-very-long-account-name-${index}`,
      cooldown: index % 2 ? { reason: 'throttle' as const, remainingMs: 125 * MINUTE } : null
    }))
    const line = renderMeterLine({
      ...base,
      elapsedMs: 1000 * 60 * MINUTE,
      turn: 123456,
      providers,
      failoverFrom: 'another-very-long-account-name'
    })
    expect(line.length).toBeLessThanOrEqual(METER_LINE_MAX_CHARS)
    expect(line.startsWith('[Knotport meter] elapsed 1000:00 · turn 123456')).toBe(true)
    expect(line).toMatch(/ \+\d+ more \(failover from [\w-]+\) · host ac-full cpu 38% mem ok/)
    expect(line.endsWith(' · slots 2/3 (run 5/8)')).toBe(true)
    expect(line).not.toContain('\n')
  })

  it('is deterministic for any provider order', () => {
    const reversed = { ...base, providers: (base.providers ?? []).toReversed() }
    expect(renderMeterLine(reversed)).toBe(renderMeterLine(base))
    expect(meterChangeBucket(reversed)).toBe(meterChangeBucket(base))
  })
})

describe('meterChangeBucket', () => {
  const key = meterChangeBucket(base)

  it('ignores ticks inside every threshold', () => {
    for (const tick of [
      { elapsedMs: 31 * MINUTE },
      { elapsedMs: 44 * MINUTE },
      { turn: 18 },
      { context: { percent: 69, estimated: true } },
      { context: { percent: 60, estimated: false } },
      {
        providers: [
          { name: 'codex', cooldown: { reason: 'quota' as const, remainingMs: 2 * MINUTE } },
          { name: 'claude', cooldown: null }
        ]
      },
      {
        host: { policyMode: 'ac-full' as const, cpuBusyPct: 95, memoryPressure: 'normal' as const }
      },
      { slots: { active: 1, target: 3 } },
      { run: { active: 7, max: 8 } }
    ]) {
      expect(meterChangeBucket({ ...base, ...tick }), JSON.stringify(tick)).toBe(key)
    }
  })

  it('moves when a tracked boundary is crossed', () => {
    for (const crossing of [
      { elapsedMs: 45 * MINUTE },
      { context: { percent: 70, estimated: true } },
      { context: null },
      {
        providers: [
          { name: 'codex', cooldown: null },
          { name: 'claude', cooldown: null }
        ]
      },
      {
        providers: [
          { name: 'codex', cooldown: { reason: 'quota' as const, remainingMs: MINUTE } },
          { name: 'claude', cooldown: { reason: 'throttle' as const, remainingMs: MINUTE } }
        ]
      },
      { failoverFrom: 'claude' },
      {
        host: {
          policyMode: 'battery-low' as const,
          cpuBusyPct: 38,
          memoryPressure: 'normal' as const
        }
      },
      {
        host: { policyMode: 'ac-full' as const, cpuBusyPct: 38, memoryPressure: 'warning' as const }
      },
      { slots: { active: 3, target: 3 } },
      { run: { active: 8, max: 8 } }
    ]) {
      expect(meterChangeBucket({ ...base, ...crossing }), JSON.stringify(crossing)).not.toBe(key)
    }
  })

  it('uses the documented thresholds', () => {
    expect(METER_ELAPSED_BUCKET_MS).toBe(15 * MINUTE)
    expect(METER_CONTEXT_BAND_PCT).toBe(10)
    const at = (elapsedMs: number) => meterChangeBucket({ ...base, elapsedMs })
    expect(at(METER_ELAPSED_BUCKET_MS - 1)).toBe(at(0))
    expect(at(METER_ELAPSED_BUCKET_MS)).not.toBe(at(0))
  })
})

describe('meterInputFromResources', () => {
  it('maps a host snapshot to accounts, power, memory and slots', () => {
    const snapshot = NATIVE_RESOURCES_SNAPSHOT
    const now = snapshot.timestamp
    const input = { ...UNKNOWN_METER_INPUT, ...meterInputFromResources(snapshot, now) }
    expect(renderMeterLine(input)).toBe(
      '[Knotport meter] elapsed ? · turn ? · context ? · quota codex cooldown 2h / claude ok (failover from codex) · host ac-full cpu 23% mem ok · slots 2/6 (run ?/?)'
    )
    // A cooldown that has run out reads as ready.
    const later = meterInputFromResources(snapshot, 1_800_007_260_001)
    expect(later.providers?.every((provider) => provider.cooldown === null)).toBe(true)
  })
})

describe('withMeterLine', () => {
  it('appends the meter as the last line, on one line', () => {
    expect(withMeterLine('No messages.\n', '[Knotport meter]\nelapsed ?')).toBe(
      'No messages.\n[Knotport meter] elapsed ?'
    )
    expect(withMeterLine('', '[Knotport meter] x')).toBe('[Knotport meter] x')
    expect(withMeterLine('text', undefined)).toBe('text')
  })
})
