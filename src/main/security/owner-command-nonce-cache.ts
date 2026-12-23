// Which signed owner commands this computer has already accepted, and for which run.

const MAX_ENTRIES = 10_000
/** A run the server hands back after a lost lease, long after it was signed, is still the same request. */
const RETENTION_SECS = 75 * 60

export type SeenOwnerCommand = { signedAt: number; runId: string | null }

export class OwnerCommandNonceCache {
  private readonly seen = new Map<string, SeenOwnerCommand>()

  get(key: string): SeenOwnerCommand | undefined {
    return this.seen.get(key)
  }

  add(key: string, command: SeenOwnerCommand, now: number): void {
    for (const [other, { signedAt }] of this.seen) {
      if (Math.abs(now - signedAt) > RETENTION_SECS) {
        this.seen.delete(other)
      }
    }
    while (this.seen.size >= MAX_ENTRIES) {
      const oldest = this.seen.keys().next().value
      if (oldest === undefined) {
        break
      }
      this.seen.delete(oldest)
    }
    this.seen.set(key, command)
  }

  clear(): void {
    this.seen.clear()
  }
}
