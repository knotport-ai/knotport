/** Public Mac checks only. The shared 24h interval also times configured release delays, so it stays as is. */
export const PUBLIC_MAC_CHECK_INTERVAL_MS = 30 * 60 * 1000
/** Spreads Macs behind one address: GitHub allows 60 anonymous requests an hour per IP. */
export const PUBLIC_MAC_CHECK_JITTER_MS = 2 * 60 * 1000
export const PUBLIC_MAC_ACTIVATION_COOLDOWN_MS = 10 * 60 * 1000
export const PUBLIC_MAC_RETRY_INITIAL_MS = 5 * 60 * 1000
export const PUBLIC_MAC_RETRY_MAX_MS = 30 * 60 * 1000
const INCOMPLETE_RELEASE_RETRY_INITIAL_MS = 2 * 60 * 1000

function backoff(initialMs: number, failures: number): number {
  return Math.min(initialMs * 2 ** failures, PUBLIC_MAC_RETRY_MAX_MS)
}

/** Decides when a public Mac looks for a release. Retries are their own calls, never inferred from a delay's value. */
export class PublicMacCheckCadence {
  private lastAttemptAt: number | null = null
  private failures = 0
  private incompleteReleases = 0

  /** Attempts count even when offline, so repeated focus cannot repeat a failing request. */
  recordAttempt(): void {
    this.lastAttemptAt = Date.now()
  }

  recordLookup(): void {
    this.failures = 0
  }

  recordCompleteRelease(): void {
    this.incompleteReleases = 0
  }

  cooledDown(): boolean {
    if (this.lastAttemptAt === null) {
      return true
    }
    const elapsed = Date.now() - this.lastAttemptAt
    // A clock moved backwards must not hold checks until it catches up.
    return elapsed < 0 || elapsed >= PUBLIC_MAC_ACTIVATION_COOLDOWN_MS
  }

  routineDelayMs(): number {
    return PUBLIC_MAC_CHECK_INTERVAL_MS + Math.floor(Math.random() * PUBLIC_MAC_CHECK_JITTER_MS)
  }

  nextRetryDelayMs(): number {
    return backoff(PUBLIC_MAC_RETRY_INITIAL_MS, this.failures++)
  }

  /** A release is often published before its last file; those holds clear within minutes. */
  nextIncompleteReleaseDelayMs(): number {
    return backoff(INCOMPLETE_RELEASE_RETRY_INITIAL_MS, this.incompleteReleases++)
  }
}
