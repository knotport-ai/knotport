/** Tells its listeners at once, then at most once per gap, with a last one for whatever came between. */
export class CoalescedNotice {
  private readonly listeners = new Set<() => void>()
  private gap: ReturnType<typeof setTimeout> | undefined
  private again = false

  constructor(private readonly gapMs: number) {}

  on(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  notify(): void {
    if (this.gap) {
      this.again = true
      return
    }
    this.gap = setTimeout(() => {
      this.gap = undefined
      if (this.again) {
        this.again = false
        this.notify()
      }
    }, this.gapMs)
    this.gap.unref?.()
    for (const listener of this.listeners) {
      listener()
    }
  }

  /** Forgets what has not been told yet. */
  clear(): void {
    clearTimeout(this.gap)
    this.gap = undefined
    this.again = false
  }

  stop(): void {
    this.clear()
    this.listeners.clear()
  }
}
