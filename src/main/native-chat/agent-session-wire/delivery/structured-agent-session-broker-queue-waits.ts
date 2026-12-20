/** Some providers finish background work without a journal wake. Recheck
 * without consuming drafts or writing a stream of refused submissions. */
export class BrokerQueueWaits {
  private disposed = false
  private readonly timers = new Map<string, NodeJS.Timeout>()
  clear(sessionId: string): void {
    clearTimeout(this.timers.get(sessionId))
    this.timers.delete(sessionId)
  }
  park(sessionId: string, wake: () => void): void {
    if (this.disposed) {
      return
    }
    this.clear(sessionId)
    this.timers.set(
      sessionId,
      setTimeout(() => {
        this.timers.delete(sessionId)
        wake()
      }, 500).unref()
    )
  }
  dispose(): void {
    this.disposed = true
    for (const timer of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
  }
}
