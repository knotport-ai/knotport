import { describe, expect, it } from 'vitest'
import { NATIVE_RESOURCES_SNAPSHOT } from '../orchestration/resources-snapshot.fixture'
import {
  METER_BUDGET_FRACTION_BUCKETS,
  METER_CONTEXT_BAND_PCT,
  METER_ELAPSED_BUCKET_MS,
  METER_LINE_MAX_CHARS,
  formatMeterDuration,
  meterBudgetFractionBucket,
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
  it('renders every field in a fixed, machine-parsable order with second-resolution elapsed', () => {
    expect(renderMeterLine(base)).toBe(
      '[Knotport meter] elapsed 42:00 · turn 17 · context ~61% (est) · quota codex cooldown 9m / claude ok · host ac-full cpu 38% mem ok · slots 2/3 (run 5/8)'
    )
    expect(renderMeterLine({ ...base, elapsedMs: 12_000 })).toContain('elapsed 00:12 ·')
    expect(formatMeterDuration(0)).toBe('00:00')
    expect(formatMeterDuration(42_000)).toBe('00:42')
    expect(formatMeterDuration(60_000)).toBe('01:00')
    expect(formatMeterDuration(3_665_000)).toBe('01:01:05')
  })

  it('renders time budget, no time limit, token budget and pacing within 200 chars', () => {
    const budgeted = renderMeterLine({
      ...base,
      elapsedMs: 12_000,
      timeBudgetMs: 60_000,
      turn: 3,
      context: { percent: 41, estimated: true },
      tokenBudget: 600_000,
      tokensSpent: 212_000,
      pacing: 'thorough',
      providers: [{ name: 'claude', cooldown: null }],
      slots: { active: 2, target: 4 },
      run: { active: 1, max: 3 }
    })
    expect(budgeted.length).toBeLessThanOrEqual(METER_LINE_MAX_CHARS)
    expect(budgeted).toContain('elapsed 00:12 of 01:00')
    expect(budgeted).toContain('tokens 212k of 600k')
    expect(budgeted).toContain('pacing thorough')
    expect(budgeted).toContain('slots 2/4 (run 1/3)')

    const unbounded = renderMeterLine({
      ...base,
      elapsedMs: 42_000,
      timeBudgetMs: null,
      pacing: 'quick'
    })
    expect(unbounded.length).toBeLessThanOrEqual(METER_LINE_MAX_CHARS)
    expect(unbounded).toContain('elapsed 00:42 · no time limit')
    expect(unbounded).toContain('pacing quick')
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
    expect(line.startsWith('[Knotport meter] elapsed 1000:00:00 · turn 123456')).toBe(true)
    expect(line).toMatch(
      /(?: \+\d+ more|40 accounts) \(failover from [\w-]+\) · host ac-full cpu 38% mem ok/
    )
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

  it('tracks 25/50/75/90/100% budget-fraction buckets and honors meterCadence', () => {
    expect(METER_BUDGET_FRACTION_BUCKETS).toEqual([0.25, 0.5, 0.75, 0.9])
    expect(meterBudgetFractionBucket(0, 100)).toBe('0')
    expect(meterBudgetFractionBucket(24, 100)).toBe('0')
    expect(meterBudgetFractionBucket(25, 100)).toBe('25')
    expect(meterBudgetFractionBucket(50, 100)).toBe('50')
    expect(meterBudgetFractionBucket(75, 100)).toBe('75')
    expect(meterBudgetFractionBucket(90, 100)).toBe('90')
    expect(meterBudgetFractionBucket(100, 100)).toBe('100')

    const budgeted = { ...base, elapsedMs: 10_000, timeBudgetMs: 100_000 }
    const b0 = meterChangeBucket(budgeted)
    const b25 = meterChangeBucket({ ...budgeted, elapsedMs: 25_000 })
    const b50 = meterChangeBucket({ ...budgeted, elapsedMs: 50_000 })
    const b75 = meterChangeBucket({ ...budgeted, elapsedMs: 75_000 })
    const b90 = meterChangeBucket({ ...budgeted, elapsedMs: 90_000 })
    expect(new Set([b0, b25, b50, b75, b90]).size).toBe(5)

    // every-turn cadence moves on turn increments; milestones cadence does not.
    const nextTurn = { ...base, turn: (base.turn ?? 0) + 1 }
    expect(meterChangeBucket(nextTurn, 'milestones')).toBe(meterChangeBucket(base, 'milestones'))
    expect(meterChangeBucket(nextTurn, 'every-turn')).not.toBe(
      meterChangeBucket(base, 'every-turn')
    )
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
