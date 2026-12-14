/** Retries only an explicit install request, and never carries it across launches. */
export class PublicUpdateRestart {
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly isBusy: () => boolean,
    private readonly onHeld: (version: string) => void,
    private readonly onReady: (version: string) => void,
    private readonly retryMs = 5000
  ) {}

  request(version: string): void {
    this.cancel()
    const check = (): void => {
      this.timer = undefined
      if (this.isBusy()) {
        this.timer = setTimeout(check, this.retryMs)
        this.onHeld(version)
      } else {
        this.onReady(version)
      }
    }
    this.timer = setTimeout(check, 0)
  }

  cancel(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}
