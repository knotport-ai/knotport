/** Another process on this computer may answer a request, which only the shared table shows. */
const SETTLEMENT_POLL_MS = 1000

/** Wakes whoever waits for one approval request to end. */
export class ApprovalSettlementWaiters {
  private readonly listeners = new Map<string, Set<() => void>>()

  settled(requestId: string): void {
    for (const listener of this.listeners.get(requestId) ?? []) {
      listener()
    }
  }

  /** Resolves when the request ends, is due another look at the table, or stops being waited for. */
  next(requestId: string, waitMs: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const waiting = this.listeners.get(requestId) ?? new Set<() => void>()
      this.listeners.set(requestId, waiting)
      const done = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        waiting.delete(done)
        if (waiting.size === 0) {
          this.listeners.delete(requestId)
        }
        resolve()
      }
      const timer = setTimeout(done, Math.min(waitMs, SETTLEMENT_POLL_MS))
      signal?.addEventListener('abort', done, { once: true })
      waiting.add(done)
    })
  }
}
