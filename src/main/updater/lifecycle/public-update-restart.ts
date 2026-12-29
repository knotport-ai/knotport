import { randomUUID } from 'node:crypto'
import type { UpdateRestartWait } from '../../../shared/updater/update-status-types'

/** Retries only an explicit install request, and never carries it across launches. */
export class PublicUpdateRestart {
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Set only once running work was seen to hold this request, and new for every request. */
  private wait: UpdateRestartWait | null = null

  constructor(
    private readonly isBusy: () => boolean,
    /** Whether the update is still ready and shows the wait that `waitId` names, or none. */
    private readonly isPending: (version: string, waitId: string | undefined) => boolean,
    private readonly onHeld: (wait: UpdateRestartWait) => void,
    private readonly onReady: (version: string) => void,
    private readonly retryMs = 5000
  ) {}

  /** Returns whether running work holds the restart. If not, it looks once more before restarting. */
  request(version: string): boolean {
    this.cancel()
    if (this.isBusy()) {
      this.hold(version)
      return true
    }
    this.checkIn(version, 0)
    return false
  }

  private checkIn(version: string, delayMs: number): void {
    this.timer = setTimeout(() => {
      if (!this.isPending(version, this.wait?.id)) {
        this.cancel()
      } else if (this.isBusy()) {
        this.hold(version)
      } else {
        this.cancel()
        this.onReady(version)
      }
    }, delayMs)
  }

  private hold(version: string): void {
    this.wait ??= { id: randomUUID(), version }
    this.checkIn(version, this.retryMs)
    this.onHeld(this.wait)
  }

  isWaiting({ id, version }: UpdateRestartWait): boolean {
    return this.wait !== null && this.wait.id === id && this.wait.version === version
  }

  cancel(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.wait = null
  }
}
