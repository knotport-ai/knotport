import { ResourcesSnapshot } from './resources-snapshot'

/** A native reading on AC power with one cooling-down account. Times are fixed for stable output. */
export const NATIVE_RESOURCES_SNAPSHOT: ResourcesSnapshot = {
  v: 1,
  timestamp: 1_800_000_060_000,
  host: {
    source: 'native',
    stale: false,
    sampledAtMs: 1_800_000_059_000,
    threads: 12,
    cpuBusyPct: 23.4,
    foregroundHeadroomPct: 71,
    ramUsedMiB: 12_390.4,
    ramTotalMiB: 32_768,
    swapUsedMiB: 0,
    memoryPressure: 'normal',
    diskFreeGiB: 210.44,
    diskTotalGiB: 994.66
  },
  power: {
    source: 'ac',
    chargePct: 100,
    remainingMinutes: null,
    lowPowerMode: false,
    thermal: 'nominal',
    policyMode: 'ac-full'
  },
  providers: [
    { name: 'claude', usedPercent: 42, ready: true, cooldown: null },
    {
      name: 'codex',
      usedPercent: 100,
      ready: false,
      cooldown: {
        reason: 'quota',
        until: 1_800_007_260_000,
        resetsAt: 1_800_007_260_000
      }
    }
  ],
  recentFailover: { from: 'codex', at: 1_800_000_000_000 },
  slots: {
    targetSlots: 6,
    maxActiveWorkers: 8,
    activeWorkers: 2,
    available: 4,
    queueDepth: 0,
    perAgentCap: 3,
    agents: [
      { name: 'claude', running: 2, available: 1 },
      { name: 'codex', running: 0, available: 3 }
    ],
    governor: {
      effectiveLimit: 6,
      configuredMax: 8,
      policyMode: 'adaptive',
      pressureState: 'headroom',
      lastDecisionReason: 'idle',
      holdRemainingMs: 0,
      queueDepth: 0
    }
  }
}

/** What a headless server without the native sampler reports. */
export const FALLBACK_RESOURCES_SNAPSHOT: ResourcesSnapshot = {
  v: 1,
  timestamp: 1_800_000_000_500,
  host: {
    source: 'fallback',
    stale: false,
    sampledAtMs: 1_800_000_000_000,
    threads: 4,
    cpuBusyPct: null,
    foregroundHeadroomPct: null,
    ramUsedMiB: 2048,
    ramTotalMiB: 8192,
    swapUsedMiB: null,
    memoryPressure: 'unknown',
    diskFreeGiB: 40,
    diskTotalGiB: 100
  },
  power: {
    source: 'unknown',
    chargePct: null,
    remainingMinutes: null,
    lowPowerMode: null,
    thermal: 'unknown',
    policyMode: 'unknown'
  },
  providers: [],
  recentFailover: null,
  slots: null
}

/** The snapshot inside one successful `knotport resources --json` response. */
export function cliJsonSnapshot(text: string): ResourcesSnapshot {
  const value: unknown = JSON.parse(text)
  if (
    !value ||
    typeof value !== 'object' ||
    !('ok' in value) ||
    value.ok !== true ||
    !('result' in value)
  ) {
    throw new Error(`Not a successful response: ${text}`)
  }
  return ResourcesSnapshot.parse(value.result)
}
