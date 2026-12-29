const MINUTE_MS = 60 * 1000
const RETRY_DELAYS_MS = [5, 10, 20, 30].map((minutes) => minutes * MINUTE_MS)
/** Spreads Macs that lost the same server at the same moment. */
export const BACKGROUND_RETRY_JITTER_MS = MINUTE_MS

const NETWORK_CODES = new Set([
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'EHOSTDOWN',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ETIMEDOUT'
])
const NETWORK_MESSAGE =
  /net::ERR_|timed out|aborted by the server|socket hang up|network (?:changed|is unreachable)/i

/**
 * Only failures to reach or finish the server are worth repeating. A checksum, signature or
 * terminal service mismatch, a full disk or anything unrecognized would fail the same way again.
 */
export function isRetryableDownloadFailure(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : ''
  if (/checksum|sha512|signature/i.test(`${code} ${error.message}`)) {
    return false
  }
  return (
    NETWORK_CODES.has(code) || code.startsWith('HTTP_ERROR_') || NETWORK_MESSAGE.test(error.message)
  )
}

/** Enough for every release a Mac meets between launches; the oldest make room. */
export const TRACKED_ATTEMPTS = 16

type Wait = { failures: number; failedAt: number; delayMs: number }

/** Adds or refreshes one entry and drops the longest untouched ones past the limit. */
function track<Value>(entries: Map<string, Value>, key: string, value: Value): void {
  entries.delete(key)
  entries.set(key, value)
  for (const oldest of entries.keys()) {
    if (entries.size <= TRACKED_ATTEMPTS) {
      return
    }
    entries.delete(oldest)
  }
}

/** When a background download may run. Kept per version and per archive, whatever triggers the check. */
export class PublicBackgroundAttempts {
  private readonly waits = new Map<string, Wait>()
  /** Archives that failed for good, by version and digest; a new manifest changes the digest. */
  private readonly refused = new Map<string, true>()

  allows(version: string, digest: string | null): boolean {
    return !this.refused.has(`${version}:${digest}`) && this.remainingMs(version) === 0
  }

  /** How long this version still waits. A clock moved backwards must not hold it until it catches up. */
  remainingMs(version: string): number {
    const wait = this.waits.get(version)
    if (!wait) {
      return 0
    }
    const elapsed = Date.now() - wait.failedAt
    return elapsed < 0 ? 0 : Math.max(0, wait.delayMs - elapsed)
  }

  /** Returns how long to wait before the next attempt. */
  recordNetworkFailure(version: string): number {
    const failures = this.waits.get(version)?.failures ?? 0
    const delayMs =
      RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)] +
      Math.floor(Math.random() * BACKGROUND_RETRY_JITTER_MS)
    track(this.waits, version, { failures: failures + 1, failedAt: Date.now(), delayMs })
    return delayMs
  }

  refuse(version: string, digest: string | null): void {
    track(this.refused, `${version}:${digest}`, true)
    this.waits.delete(version)
  }

  /** A manual check or a new choice in Settings starts over. */
  reset(): void {
    this.waits.clear()
    this.refused.clear()
  }
}
