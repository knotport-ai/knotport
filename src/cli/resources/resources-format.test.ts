import { describe, expect, it } from 'vitest'
import {
  FALLBACK_RESOURCES_SNAPSHOT,
  NATIVE_RESOURCES_SNAPSHOT
} from '../../shared/orchestration/resources-snapshot.fixture'
import { formatResourcesSnapshot, formatSpan } from './resources-format'

describe('formatResourcesSnapshot', () => {
  it('prints a native reading, the slot budget and each account on one screen', () => {
    expect(formatResourcesSnapshot(NATIVE_RESOURCES_SNAPSHOT).split('\n')).toEqual([
      'Host      native sampler · sampled 1s ago',
      'CPU       23% busy · 71% foreground headroom · 12 threads',
      'Memory    12.1 GiB used of 32.0 GiB · pressure normal · swap 0.0 GiB',
      'Disk      210.4 GiB free of 994.7 GiB',
      'Power     AC · 100% · low power off · thermal nominal · policy ac-full',
      'Slots     2 of 6 in use · 4 available · max 8 · 3 per agent · 0 queued',
      'Governor  adaptive · headroom · idle',
      '  claude  2 running · 1 available',
      '  codex  0 running · 3 available',
      'Accounts',
      '  claude  42% used · ready',
      '  codex  100% used · cooling down (quota) for 2h · quota resets in 2h',
      'Failover  last switched away from codex 1m ago'
    ])
  })

  it('prints a headless fallback reading with unknown values and no worker pool', () => {
    expect(formatResourcesSnapshot(FALLBACK_RESOURCES_SNAPSHOT).split('\n')).toEqual([
      'Host      fallback sampler · sampled 1s ago',
      'CPU       — busy · — foreground headroom · 4 threads',
      'Memory    2.0 GiB used of 8.0 GiB · pressure unknown · swap —',
      'Disk      40.0 GiB free of 100.0 GiB',
      'Power     unknown · — · low power — · thermal unknown · policy unknown',
      'Slots     unavailable on this host',
      'Accounts  no usage readings or cooldowns'
    ])
  })

  it('marks a stale reading, battery time left and a governor hold', () => {
    const text = formatResourcesSnapshot({
      ...NATIVE_RESOURCES_SNAPSHOT,
      host: { ...NATIVE_RESOURCES_SNAPSHOT.host, stale: true },
      power: {
        ...NATIVE_RESOURCES_SNAPSHOT.power,
        source: 'battery',
        chargePct: 18,
        remainingMinutes: 95,
        policyMode: 'battery-low'
      },
      slots: NATIVE_RESOURCES_SNAPSHOT.slots && {
        ...NATIVE_RESOURCES_SNAPSHOT.slots,
        governor: {
          ...NATIVE_RESOURCES_SNAPSHOT.slots.governor,
          pressureState: 'pressure',
          lastDecisionReason: 'battery',
          holdRemainingMs: 4000
        }
      }
    })
    expect(text).toContain('Host      native sampler · sampled 1s ago · stale')
    expect(text).toContain(
      'Power     battery · 18% · 1h 35m left · low power off · thermal nominal · policy battery-low'
    )
    expect(text).toContain('Governor  adaptive · pressure · battery · next step in 4s')
  })
})

it('formats spans in seconds, minutes and hours, never negative', () => {
  expect([-5, 0, 44_600, 90_000, 3_600_000, 7_500_000].map(formatSpan)).toEqual([
    '0s',
    '0s',
    '45s',
    '2m',
    '1h',
    '2h 5m'
  ])
})
