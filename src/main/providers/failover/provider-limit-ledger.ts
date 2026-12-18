// What this Knotport has seen each agent's account refuse lately, so failover and worker starts skip
// an agent that is out of quota, throttling, unavailable, or failing to start until it should work again.

export type ProviderUnavailableReason = 'quota' | 'throttle' | 'start-failed' | 'transient'

export type ProviderUnavailability = {
  reason: ProviderUnavailableReason
  /** Epoch ms when the agent is worth trying again. */
  until: number
  /** The reset the agent named for a spent quota. */
  resetsAt?: number
}

/** A spent quota whose agent named no reset is tried again after this. */
const QUOTA_UNKNOWN_RESET_MS = 60 * 60_000
/** Keep new work off a throttled account while its current turn retries. */
const THROTTLE_COOLDOWN_MS = 5 * 60_000
const START_FAILURE_COOLDOWN_MS = 10 * 60_000
/** A provider that stayed unavailable through a retry is left alone this long. */
const TRANSIENT_COOLDOWN_MS = 10 * 60_000

const COOLDOWN_MS: Record<Exclude<ProviderUnavailableReason, 'quota'>, number> = {
  throttle: THROTTLE_COOLDOWN_MS,
  'start-failed': START_FAILURE_COOLDOWN_MS,
  transient: TRANSIENT_COOLDOWN_MS
}

export class ProviderLimitLedger {
  private lastSwitch?: { from: string; at: number }

  switched(from: string): void {
    this.lastSwitch = { from, at: this.clock() }
    for (const listener of this.listeners) {
      listener()
    }
  }

  recentSwitch() {
    return this.lastSwitch
  }

  private readonly listeners = new Set<() => void>()

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  liveLimits(): Record<string, { until: number; resetsAt?: number }> {
    const limits: Record<string, { until: number; resetsAt?: number }> = {}
    for (const agent of this.entries.keys()) {
      const entry = this.get(agent)
      // Only a limit the account hit is a live limit; a failed start or an outage is not one.
      if (entry && (entry.reason === 'quota' || entry.reason === 'throttle')) {
        limits[agent] = { until: entry.until, resetsAt: entry.resetsAt }
      }
    }
    return limits
  }

  private readonly entries = new Map<string, ProviderUnavailability>()

  constructor(private readonly clock: () => number = Date.now) {}

  record(
    agent: string,
    reason: ProviderUnavailableReason,
    resetsAt?: number
  ): ProviderUnavailability {
    const now = this.clock()
    const until =
      reason === 'quota'
        ? resetsAt !== undefined && Number.isFinite(resetsAt)
          ? resetsAt
          : now + QUOTA_UNKNOWN_RESET_MS
        : now + COOLDOWN_MS[reason]
    const previous = this.get(agent)
    // A spent quota outranks a shorter cooldown recorded meanwhile.
    const entry =
      previous && previous.until > until
        ? previous
        : { reason, until, ...(reason === 'quota' && resetsAt !== undefined ? { resetsAt } : {}) }
    if (entry.until > now && entry !== previous) {
      this.entries.set(agent, entry)
      for (const listener of this.listeners) {
        listener()
      }
    }
    return entry
  }

  /** A turn that ran proves throttling or a failed start is over; only a reset ends a quota. */
  succeeded(agent: string): void {
    const entry = this.entries.get(agent)
    if (entry && entry.reason !== 'quota') {
      this.entries.delete(agent)
      for (const listener of this.listeners) {
        listener()
      }
    }
  }

  get(agent: string): ProviderUnavailability | undefined {
    const entry = this.entries.get(agent)
    if (entry && entry.until <= this.clock()) {
      this.entries.delete(agent)
      return undefined
    }
    return entry
  }

  unavailableAgents(): Set<string> {
    const agents = new Set<string>()
    for (const agent of this.entries.keys()) {
      if (this.get(agent)) {
        agents.add(agent)
      }
    }
    return agents
  }
}

export const providerLimitLedger = new ProviderLimitLedger()
