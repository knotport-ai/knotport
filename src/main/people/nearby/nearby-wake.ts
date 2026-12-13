const ACTIVE_DELAY_MS = 500
const IDLE_DELAY_MS = 4_000

export class NearbyWake {
  private timer: NodeJS.Timeout | undefined
  private delay = ACTIVE_DELAY_MS

  constructor(private readonly tick: () => void) {}

  schedule(deadline: number | null, backOff: boolean): void {
    clearTimeout(this.timer)
    this.delay = backOff ? Math.min(this.delay * 2, IDLE_DELAY_MS) : ACTIVE_DELAY_MS
    if (deadline === null) {
      this.timer = undefined
      return
    }
    const delay = Math.max(1, Math.min(this.delay, deadline * 1_000 - Date.now()))
    this.timer = setTimeout(this.tick, delay).unref()
  }
}
