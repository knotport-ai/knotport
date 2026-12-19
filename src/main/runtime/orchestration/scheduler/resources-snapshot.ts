import { availableParallelism, totalmem } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import type { RateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { ResourceTelemetrySnapshot } from '../../../../shared/orchestration/resource-telemetry'
import type {
  ResourcesProvider,
  ResourcesSlots,
  ResourcesSnapshot
} from '../../../../shared/orchestration/resources-snapshot'
import { fallbackResourceSample } from '../../../native-backend/resource-telemetry'
import {
  providerLimitLedger,
  type ProviderLimitLedger
} from '../../../providers/failover/provider-limit-ledger'
import { workerAgentPool } from '../workers/agent-slots/worker-agent-slots-runtime'
import { readRateLimits, usage, type PoolRuntime } from './pool-resources'

/** A sampler that has not answered by then is reported as the fallback reading. */
export const RESOURCES_TELEMETRY_TIMEOUT_MS = 5000

export type ResourcesSnapshotSources = {
  /** The host sample the Tasks page shows for this workspace. */
  telemetry: () => Promise<ResourceTelemetrySnapshot>
  /** The volume the fallback reading measures. */
  workspace: string
  ledger?: ProviderLimitLedger
  clock?: () => number
  telemetryTimeoutMs?: number
}

const MiB = 1024 * 1024

function unavailableSample(now: number): ResourceTelemetrySnapshot {
  return {
    v: 1,
    seq: 0,
    sampledAtMs: now,
    stale: true,
    source: 'fallback',
    host: {
      cpuBusyPct: null,
      foregroundHeadroomPct: null,
      ramUsedMiB: null,
      ramTotalMiB: totalmem() / MiB,
      swapUsedMiB: null,
      memoryPressure: 'unknown',
      diskFreeGiB: null,
      diskTotalGiB: null
    },
    power: {
      source: 'unknown',
      chargePct: null,
      remainingMinutes: null,
      lowPowerMode: null,
      thermal: 'unknown',
      policyMode: 'unknown'
    }
  }
}

async function hostSample(sources: ResourcesSnapshotSources): Promise<ResourceTelemetrySnapshot> {
  const clock = sources.clock ?? Date.now
  const fallback = () =>
    fallbackResourceSample(sources.workspace).catch(() => unavailableSample(clock()))
  const timer = new AbortController()
  try {
    const late = delay(sources.telemetryTimeoutMs ?? RESOURCES_TELEMETRY_TIMEOUT_MS, undefined, {
      signal: timer.signal
    }).then(fallback, () => null)
    return (await Promise.race([sources.telemetry(), late])) ?? (await fallback())
  } catch {
    return await fallback()
  } finally {
    timer.abort()
  }
}

/** Accounts with a usage reading or a cooldown, by name. */
export function providerReadiness(
  rates: RateLimitState | null,
  ledger: ProviderLimitLedger
): ResourcesProvider[] {
  const quotas = new Map(usage(rates).map(({ name, usedPercent }) => [name, usedPercent]))
  const names = new Set([...quotas.keys(), ...ledger.unavailableAgents()])
  return [...names]
    .filter((name) => name.length > 0)
    .sort()
    .map((name) => {
      const entry = ledger.get(name)
      const used = quotas.get(name)
      return {
        name,
        usedPercent: used === undefined ? null : Math.max(0, used),
        ready: !entry,
        cooldown: entry
          ? {
              reason: entry.reason,
              until: Math.round(entry.until),
              resetsAt: entry.resetsAt === undefined ? null : Math.round(entry.resetsAt)
            }
          : null
      }
    })
}

/** The governor's budget and who holds it. Null when this host cannot open its worker pool. */
export async function readSlotBudget(runtime: PoolRuntime): Promise<ResourcesSlots | null> {
  try {
    const pool = workerAgentPool(runtime)
    await pool.slots.refresh()
    const { active, agents } = pool.slots.occupancy()
    const governor = pool.governor
    const perAgentCap = pool.accountCap()
    const available = Math.max(0, governor.effectiveLimit - active)
    return {
      targetSlots: governor.effectiveLimit,
      maxActiveWorkers: governor.configuredMax,
      activeWorkers: active,
      available,
      queueDepth: governor.queueDepth,
      perAgentCap,
      agents: [...agents]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, running]) => ({
          name,
          running,
          available: Math.min(available, Math.max(0, perAgentCap - running))
        })),
      governor
    }
  } catch {
    return null
  }
}

/** One read of everything the Tasks page resource monitor shows. Every source degrades instead of throwing. */
export async function readResourcesSnapshot(
  runtime: PoolRuntime,
  sources: ResourcesSnapshotSources
): Promise<ResourcesSnapshot> {
  const ledger = sources.ledger ?? providerLimitLedger
  const clock = sources.clock ?? Date.now
  const [sample, rates, slots] = await Promise.all([
    hostSample(sources),
    readRateLimits(runtime),
    readSlotBudget(runtime)
  ])
  const { source, stale, sampledAtMs, host, power } = sample
  return {
    v: 1,
    timestamp: clock(),
    host: { ...host, source, stale, sampledAtMs, threads: availableParallelism() },
    power,
    providers: providerReadiness(rates, ledger),
    recentFailover: ledger.recentSwitch() ?? null,
    slots
  }
}
