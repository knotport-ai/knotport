import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { z } from 'zod'

export const ResourceTelemetryParams = lazyZodSchema(() =>
  z
    .strictObject({
      worktreeId: z.string().min(1).max(4096).optional()
    })
    .default({})
)

export type ResourceTelemetryRequest = z.input<typeof ResourceTelemetryParams>
const percent = lazyZodSchema(() => z.number().min(0).max(100).nullable())
const quantity = lazyZodSchema(() => z.number().nonnegative().nullable())

export const ResourceHost = lazyZodSchema(() =>
  z.object({
    cpuBusyPct: percent,
    foregroundHeadroomPct: percent,
    ramUsedMiB: quantity,
    ramTotalMiB: quantity,
    swapUsedMiB: quantity,
    memoryPressure: z.enum(['normal', 'warning', 'critical', 'unknown']),
    diskFreeGiB: quantity,
    diskTotalGiB: quantity
  })
)

export const ResourcePower = lazyZodSchema(() =>
  z.object({
    source: z.enum(['ac', 'battery', 'unknown']),
    chargePct: percent,
    remainingMinutes: quantity,
    lowPowerMode: z.boolean().nullable(),
    thermal: z.enum(['nominal', 'fair', 'serious', 'critical', 'unknown'])
  })
)

export const ResourcePolicyMode = lazyZodSchema(() =>
  z.enum(['ac-full', 'battery-eco', 'battery-low', 'sleep-paused', 'unknown'])
)
export type ResourcePolicyMode = z.infer<typeof ResourcePolicyMode>

const count = lazyZodSchema(() => z.number().int().nonnegative())
export const LeaseHealth = lazyZodSchema(() =>
  z.object({
    active: count,
    departed: count,
    ambiguous: count,
    orphaned: count,
    missing: count,
    mismatched: count,
    cursor: count,
    connection: z.enum(['connecting', 'replaying', 'live', 'reconnecting', 'fenced']),
    resynced: z.boolean()
  })
)
export type LeaseHealth = z.infer<typeof LeaseHealth>

/** seq orders published observations across reconnects. Null quantities are unavailable.
 * Age is Date.now() - sampledAtMs. A stale replay keeps the original timestamp. */
export const ResourceTelemetrySnapshot = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    seq: z.number().int().nonnegative(),
    sampledAtMs: z.number().int().nonnegative(),
    stale: z.boolean(),
    source: z.enum(['native', 'fallback']),
    leases: LeaseHealth.optional(),
    host: ResourceHost,
    power: ResourcePower.extend({ policyMode: ResourcePolicyMode })
  })
)
export type ResourceTelemetrySnapshot = z.infer<typeof ResourceTelemetrySnapshot>

/** Descriptive labels only. There is no admission controller in the observation layer. */
export function resourcePolicyMode(
  power: z.infer<typeof ResourcePower>,
  sleeping: boolean
): ResourcePolicyMode {
  if (sleeping) {
    return 'sleep-paused'
  }
  if (power.source === 'unknown') {
    return 'unknown'
  }
  if (power.lowPowerMode || power.thermal === 'critical' || power.thermal === 'serious') {
    return 'battery-low'
  }
  if (power.source === 'ac') {
    return power.lowPowerMode === false && power.thermal !== 'unknown' ? 'ac-full' : 'unknown'
  }
  if (
    (power.chargePct !== null && power.chargePct <= 20) ||
    (power.remainingMinutes !== null && power.remainingMinutes < 20)
  ) {
    return 'battery-low'
  }
  return power.chargePct === null ? 'unknown' : 'battery-eco'
}
