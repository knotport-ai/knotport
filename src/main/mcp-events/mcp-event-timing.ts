// When the inbox waits, and for how long.

export const MCP_EVENT_TIMING = {
  retryBaseMs: 1_000,
  retryMaxMs: 10 * 60_000,
  /** A subscription that lasted this long starts its next retries from the shortest wait again. */
  stableMs: 60_000,
  /** How often a cursor that moved while nothing arrived is saved. */
  cursorSaveMs: 15_000,
  /** After a wake, subscriptions reconnect spread over this long. */
  wakeJitterMs: 10_000,
  /** How long a server that offers no events is left alone. */
  reprobeMs: 24 * 60 * 60_000,
  /** A second refused cursor within this long means the server refuses the subscription itself. */
  cursorResetWindowMs: 60 * 60_000,
  pollIntervalFloorMs: 1_000,
  /** How often rows past their age and subscriptions nothing uses are removed. */
  tidyMs: 60 * 60_000,
  /** A consumer that has not settled a row by then is handed it again. */
  rowLimitMs: 2 * 60_000
} as const

export type McpEventTiming = { [K in keyof typeof MCP_EVENT_TIMING]: number }

/** Doubling waits, each somewhere in its upper half so subscriptions that failed together do not
 *  retry together. A wait the server asked for is never cut short. */
export function mcpEventRetryDelayMs(
  timing: Pick<McpEventTiming, 'retryBaseMs' | 'retryMaxMs'>,
  failures: number,
  retryAfterMs: number | undefined,
  random: () => number
): number {
  const base = Math.min(timing.retryBaseMs * 2 ** Math.min(failures, 30), timing.retryMaxMs)
  return Math.round(
    Math.max(base * (0.5 + random() / 2), (retryAfterMs ?? 0) * (1 + random() / 10))
  )
}

/** Resolves after the wait or as soon as the signal aborts. Never keeps the process alive. */
export function pauseUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    timer.unref?.()
    signal.addEventListener('abort', finish, { once: true })
  })
}

/** The promise's own outcome, or a rejection as soon as the signal aborts. */
export function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(new Error('Stopped.'))
    if (signal.aborted) {
      abort()
    }
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
