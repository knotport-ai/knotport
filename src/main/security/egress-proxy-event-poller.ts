import type { EgressBlockedDomainEvent } from './egress-proxy-control'

const DEFAULT_POLL_INTERVAL_MS = 1_500
const MAX_POLL_BACKOFF_MS = 30_000
const MAX_SEEN_BLOCKED_EVENTS = 1_000

/**
 * Demand-driven blocked-domain event poller with bounded FIFO deduplication and exponential
 * backoff. Schedules timers only while the daemon is running and at least one listener is attached.
 */
export class EgressBlockedEventPoller {
  private pollIntervalMs = DEFAULT_POLL_INTERVAL_MS
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private pollInFlight = false
  private pollFailureStreak = 0
  private readonly seenIds = new Set<string>()
  private readonly listeners = new Set<(event: EgressBlockedDomainEvent) => void>()

  constructor(
    private readonly isRunning: () => boolean,
    private readonly fetchEvents: () => Promise<EgressBlockedDomainEvent[]>
  ) {}

  configureInterval(intervalMs: number | undefined): void {
    this.pollIntervalMs = intervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.pollFailureStreak = 0
    this.sync()
  }

  subscribe(listener: (event: EgressBlockedDomainEvent) => void): () => void {
    this.listeners.add(listener)
    this.sync()
    return () => {
      this.listeners.delete(listener)
      this.sync()
    }
  }

  sync(): void {
    if (this.isRunning() && this.listeners.size > 0 && this.pollIntervalMs > 0) {
      this.scheduleNext()
    } else {
      this.stop()
    }
  }

  stop(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
  }

  clearSeen(): void {
    this.seenIds.clear()
  }

  isScheduled(): boolean {
    return this.pollTimer !== null
  }

  get seenCount(): number {
    return this.seenIds.size
  }

  async pollNow(): Promise<EgressBlockedDomainEvent[]> {
    const events = await this.fetchEvents()
    const fresh: EgressBlockedDomainEvent[] = []
    for (const event of events) {
      if (this.seenIds.has(event.eventId)) {
        continue
      }
      this.recordSeen(event.eventId)
      fresh.push(event)
      for (const listener of this.listeners) {
        try {
          listener(event)
        } catch {
          // Listener failures must never disrupt security polling.
        }
      }
    }
    return fresh
  }

  private recordSeen(eventId: string): void {
    this.seenIds.add(eventId)
    while (this.seenIds.size > MAX_SEEN_BLOCKED_EVENTS) {
      const oldest = this.seenIds.values().next().value
      if (oldest === undefined) {
        break
      }
      this.seenIds.delete(oldest)
    }
  }

  private scheduleNext(): void {
    if (
      this.pollTimer !== null ||
      this.pollInFlight ||
      !this.isRunning() ||
      this.listeners.size === 0 ||
      this.pollIntervalMs <= 0
    ) {
      return
    }
    const backoffFactor = Math.min(16, 2 ** this.pollFailureStreak)
    const delayMs = Math.min(MAX_POLL_BACKOFF_MS, this.pollIntervalMs * backoffFactor)
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      if (!this.isRunning() || this.listeners.size === 0) {
        return
      }
      this.pollInFlight = true
      void this.pollNow()
        .then(() => {
          this.pollFailureStreak = 0
        })
        .catch(() => {
          this.pollFailureStreak = Math.min(this.pollFailureStreak + 1, 5)
        })
        .finally(() => {
          this.pollInFlight = false
          this.sync()
        })
    }, delayMs)
    this.pollTimer.unref?.()
  }
}
