import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { z } from 'zod'
import { ResourceHost, ResourcePolicyMode, ResourcePower } from './resource-telemetry'
import { GovernorState } from './scheduler'

const count = lazyZodSchema(() => z.number().int().nonnegative())
const epochMs = lazyZodSchema(() => z.number().int().nonnegative())
const name = lazyZodSchema(() => z.string().min(1).max(256))

export const ProviderUnavailableReason = lazyZodSchema(() =>
  z.enum(['quota', 'throttle', 'start-failed', 'transient'])
)

/** One agent account: its last usage reading and whether failover and worker starts skip it now. */
export const ResourcesProvider = lazyZodSchema(() =>
  z.object({
    name,
    /** The session, weekly or monthly window the Tasks page shows, rounded; null without a reading. */
    usedPercent: z.number().min(0).nullable(),
    /** False while the account is cooling down after a refusal; failover and worker starts skip it. */
    ready: z.boolean(),
    cooldown: z
      .object({
        reason: ProviderUnavailableReason,
        until: epochMs,
        resetsAt: epochMs.nullable()
      })
      .nullable()
  })
)
export type ResourcesProvider = z.infer<typeof ResourcesProvider>

/** The worker slot budget. Null when this host has no worker pool to read. */
export const ResourcesSlots = lazyZodSchema(() =>
  z.object({
    /** The governor's current host-wide limit. */
    targetSlots: count,
    /** The configured ceiling the governor never exceeds. */
    maxActiveWorkers: count,
    activeWorkers: count,
    available: count,
    queueDepth: count,
    perAgentCap: count,
    agents: z.array(z.object({ name: z.string().max(256), running: count, available: count })),
    governor: GovernorState
  })
)
export type ResourcesSlots = z.infer<typeof ResourcesSlots>

/** What `knotport resources` prints: the host, power, account and slot numbers the Tasks page reads. */
export const ResourcesSnapshot = lazyZodSchema(() =>
  z.object({
    v: z.literal(1),
    timestamp: epochMs,
    host: ResourceHost.extend({
      source: z.enum(['native', 'fallback']),
      stale: z.boolean(),
      sampledAtMs: epochMs,
      threads: count
    }),
    power: ResourcePower.extend({ policyMode: ResourcePolicyMode }),
    providers: z.array(ResourcesProvider),
    recentFailover: z.object({ from: name, at: epochMs }).nullable(),
    slots: ResourcesSlots.nullable()
  })
)
export type ResourcesSnapshot = z.infer<typeof ResourcesSnapshot>
