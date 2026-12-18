import { availableParallelism, totalmem } from 'node:os'
import { statfs } from 'node:fs/promises'
import type { Frame, Pool } from '../../../../shared/orchestration/scheduler'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { workerAgentPool } from '../workers/agent-slots/worker-agent-slots-runtime'

export type PoolRuntime = Pick<KnotportRuntimeService, 'getOrchestrationDb' | 'requireStore'> &
  Partial<Pick<KnotportRuntimeService, 'peekStore' | 'getUsageRateLimits'>>

/** Each account's session, weekly or monthly usage, the one window the Tasks page shows. */
export function usage(state?: RateLimitState | null): Frame['quotas'] {
  if (!state) {
    return []
  }
  const quotas: Frame['quotas'] = []
  const providers = Object.values(state).filter(
    (value): value is ProviderRateLimits =>
      value !== null &&
      typeof value === 'object' &&
      'provider' in value &&
      typeof value.provider === 'string'
  )
  for (const limits of providers) {
    const window = limits.session ?? limits.weekly ?? limits.monthly
    if (window) {
      quotas.push({ name: limits.provider, usedPercent: Math.round(window.usedPercent) })
    }
  }
  return quotas
}

/** The cached usage reading; it never fetches, and a host without one reads as none. */
export async function readRateLimits(runtime: PoolRuntime): Promise<RateLimitState | null> {
  try {
    return (await runtime.getUsageRateLimits?.()?.getState()) ?? null
  } catch {
    return null
  }
}

const MiB = 1024 * 1024

/** The worker pool the Tasks page schedules against, with the slots the named agents hold. */
export async function readPoolResources(
  runtime: PoolRuntime,
  agents: string[]
): Promise<Pick<Frame, 'slots' | 'quotas'> & Omit<Pool, 'revision'>> {
  const [rates, disk] = await Promise.all([
    readRateLimits(runtime),
    statfs(process.cwd()).catch(() => null)
  ])
  const pool = workerAgentPool(runtime)
  await pool.slots.refresh()
  const { slots, governor } = pool
  return {
    id: 'workers',
    host: 'local',
    capacity: governor.effectiveLimit,
    governor,
    hostThreads: availableParallelism(),
    memoryMiB: Math.floor(totalmem() / MiB),
    scratchMiB: disk ? Math.floor((disk.bavail * disk.bsize) / MiB) : 0,
    accountCap: pool.accountCap(),
    quotas: usage(rates),
    slots: slots.usage(agents)
  }
}
