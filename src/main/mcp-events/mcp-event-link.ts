// One source's connection, shared by its subscriptions: opened once however many ask, and tried again
// after growing waits while the server cannot be reached.
import { mcpEventFailureOf, mcpEventFailurePasses } from './mcp-event-failure'
import type { McpEventSession } from './mcp-event-session'
import { mcpEventRetryDelayMs, pauseUnlessAborted, unlessAborted } from './mcp-event-timing'
import type { McpEventTiming } from './mcp-event-timing'

export type McpEventLinkDeps = {
  /** The signal aborts when the link closes: nothing may be sent after that. */
  open: (signal: AbortSignal) => Promise<McpEventSession>
  onConnected: () => void
  onUnreachable: (message: string) => void
  timing: Pick<McpEventTiming, 'retryBaseMs' | 'retryMaxMs'>
  random: () => number
}

export class McpEventLink {
  private readonly stopping = new AbortController()
  private current: McpEventSession | null = null
  private opening: Promise<McpEventSession> | null = null

  constructor(private readonly deps: McpEventLinkDeps) {}

  /** Waits out an unreachable server; rejects when trying again cannot help, or on close. */
  session(): Promise<McpEventSession> {
    if (this.current && !this.current.closed) {
      return Promise.resolve(this.current)
    }
    this.opening ??= this.open().finally(() => {
      this.opening = null
    })
    return unlessAborted(this.opening, this.stopping.signal)
  }

  /** Ends everything on it before it first waits: a connection still opening sends nothing more. */
  async close(): Promise<void> {
    this.stopping.abort()
    this.opening?.catch(() => undefined)
    await this.current?.close()
  }

  private async open(): Promise<McpEventSession> {
    const { signal } = this.stopping
    for (let failures = 0; ; failures += 1) {
      try {
        const session = await this.deps.open(signal)
        if (signal.aborted) {
          await session.close()
          throw new Error('Stopped.')
        }
        this.current = session
        this.deps.onConnected()
        return session
      } catch (error) {
        const failure = mcpEventFailureOf(error)
        if (signal.aborted || !mcpEventFailurePasses(failure)) {
          throw error
        }
        this.deps.onUnreachable(failure.message)
        const asked = failure.kind === 'transient' ? failure.retryAfterMs : undefined
        await pauseUnlessAborted(
          mcpEventRetryDelayMs(this.deps.timing, failures, asked, this.deps.random),
          signal
        )
      }
      if (signal.aborted) {
        throw new Error('Stopped.')
      }
    }
  }
}
