// What this Knotport has seen each agent's account refuse lately, so failover and worker starts skip
// an agent that is out of quota, throttling, or failing to start until it should work again.

export type ProviderUnavailableReason = 'quota' | 'throttle' | 'start-failed'

export type ProviderUnavailability = {
  reason: ProviderUnavailableReason
  /** Epoch ms when the agent is worth trying again. */
  until: number
  /** The reset the agent named for a spent quota. */
  resetsAt?: number
}

/** A spent quota whose agent named no reset is tried again after this. */
const QUOTA_UNKNOWN_RESET_MS = 60 * 60_000
/** Throttling that outlasted its retries keeps new work off that account for this long. */
const THROTTLE_COOLDOWN_MS = 5 * 60_000
const START_FAILURE_COOLDOWN_MS = 10 * 60_000

export class ProviderLimitLedger {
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
        ? resetsAt !== undefined && resetsAt > now
          ? resetsAt
          : now + QUOTA_UNKNOWN_RESET_MS
        : now + (reason === 'throttle' ? THROTTLE_COOLDOWN_MS : START_FAILURE_COOLDOWN_MS)
    const previous = this.get(agent)
    // A spent quota outranks a shorter cooldown recorded meanwhile.
    const entry =
      previous && previous.until > until
        ? previous
        : { reason, until, ...(reason === 'quota' && resetsAt !== undefined ? { resetsAt } : {}) }
    this.entries.set(agent, entry)
    return entry
  }

  /** A turn that ran proves throttling or a failed start is over; only a reset ends a quota. */
  succeeded(agent: string): void {
    const entry = this.entries.get(agent)
    if (entry && entry.reason !== 'quota') {
      this.entries.delete(agent)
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
