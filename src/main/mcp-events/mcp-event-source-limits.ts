// What one source's connections have learnt and the next one has to keep to.

/** Refreshes that may fail in a row before the source needs a sign-in. With the waits between them
 *  that is a quarter of an hour or so, longer than a sign-in service is usually away. */
export const REFRESH_TRIES = 10

export class McpEventSourceLimits {
  private quietUntil = 0
  private refreshFailures = 0

  constructor(private readonly now: () => number) {}

  /** How long the server asked to be left alone, if it still is. */
  get waitMs(): number | undefined {
    const wait = this.quietUntil - this.now()
    return wait > 0 ? wait : undefined
  }

  /** The latest deadline holds: a shorter wait asked for meanwhile does not end a longer one. */
  leaveAloneFor(ms: number): void {
    this.quietUntil = Math.max(this.quietUntil, this.now() + ms)
  }

  /** Counts one more failed refresh. False once there have been too many. */
  mayRefreshAgain(): boolean {
    this.refreshFailures += 1
    return this.refreshFailures < REFRESH_TRIES
  }

  /** The credential works, or may be another one now. */
  forgetRefreshes(): void {
    this.refreshFailures = 0
  }
}
