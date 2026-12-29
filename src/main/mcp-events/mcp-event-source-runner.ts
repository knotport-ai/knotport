// Keeps one source's subscriptions running: each way one can end is either waited out, started again
// once, or left stopped.
import type { McpEventConnectionResolver } from './mcp-event-connection'
import {
  mcpEventErrorCategory,
  mcpEventFailurePasses,
  type McpEventLastingFailure
} from './mcp-event-failure'
import { McpEventLink } from './mcp-event-link'
import { McpEventReceiver, type McpEventReceiverDeps } from './mcp-event-receiver'
import type { OpenMcpEventSession } from './mcp-event-session'
import { McpEventSourceLimits } from './mcp-event-source-limits'
import type { McpEventStoreRemote } from './mcp-event-store-ops'
import { mcpEventRetryDelayMs, pauseUnlessAborted, type McpEventTiming } from './mcp-event-timing'
import type {
  McpEventDeliveryMode,
  McpEventSource,
  McpEventSourceChange,
  McpEventSubscription,
  McpEventSubscriptionState
} from './mcp-event-types'

/** How a subscription stands: `unsupported` is about its server, so the row itself stays as it was. */
export type McpEventStanding = McpEventSubscriptionState | 'unsupported'

export type McpEventRunnerDeps = McpEventReceiverDeps & {
  openSession: OpenMcpEventSession
  resolve: McpEventConnectionResolver
  clientVersion: string
  timing: McpEventTiming
  random: () => number
  onStanding: (subId: string, standing: McpEventStanding, message: string | null) => void
}

type Followed = {
  readonly receiver: McpEventReceiver
  /** Stopped for good, until something about the source changes. */
  parked: boolean
  stopping: AbortController
  running: Promise<void>
}

const MESSAGE_LIMIT = 300

export class McpEventSourceRunner {
  private readonly followed = new Map<string, Followed>()
  private readonly limits: McpEventSourceLimits
  private link: McpEventLink | null = null
  private unsupportedUntil = 0
  private reprobe: ReturnType<typeof setTimeout> | undefined
  private lastError: string | null = null
  private stopped = false

  constructor(
    private readonly source: McpEventSource,
    private readonly deps: McpEventRunnerDeps
  ) {
    this.limits = new McpEventSourceLimits(deps.now)
    if (source.supported === false && source.lastListAt !== null) {
      this.leaveAloneUntil(source.lastListAt + deps.timing.reprobeMs)
    }
  }

  follow(sub: McpEventSubscription, delivery?: McpEventDeliveryMode): void {
    const known = this.followed.get(sub.subId)
    if (known) {
      // Its consumers changed, and so perhaps how far back the next connection reaches.
      known.receiver.sub = sub
      return
    }
    if (this.stopped) {
      return
    }
    const followed: Followed = {
      receiver: new McpEventReceiver(sub, delivery, this.deps),
      parked: false,
      stopping: new AbortController(),
      running: Promise.resolve()
    }
    this.followed.set(sub.subId, followed)
    // A sign-in may have been renewed since; anything else that stopped it still holds.
    if (sub.state !== 'active' && sub.state !== 'needs_sign_in') {
      followed.parked = true
      this.deps.onStanding(sub.subId, sub.state, sub.lastError)
      return
    }
    this.start(followed, 0)
  }

  async unfollow(subId: string): Promise<void> {
    const followed = this.followed.get(subId)
    if (!followed) {
      return
    }
    this.followed.delete(subId)
    followed.stopping.abort()
    await followed.running
    if (this.followed.size === 0) {
      await this.disconnect()
    }
  }

  /** Saves every cursor that moved since it was last saved. */
  async saveCursors(): Promise<void> {
    await Promise.all([...this.followed.values()].map(({ receiver }) => receiver.saveCursor()))
  }

  /** Reconnects what is running, spread out: after a sleep every connection is likely dead. */
  reconnect(): Promise<void> {
    return this.restart((followed) => !followed.parked, this.deps.timing.wakeJitterMs)
  }

  /** Tries every subscription again, stopped or not. */
  retry(changed: McpEventSourceChange): Promise<void> {
    if (changed === 'server') {
      clearTimeout(this.reprobe)
      this.unsupportedUntil = 0
    }
    this.limits.forgetRefreshes()
    return this.restart(() => true, 0)
  }

  /** Before it first waits, everything is told to stop and nothing more is sent. */
  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.reprobe)
    const followed = [...this.followed.values()]
    for (const entry of followed) {
      entry.stopping.abort()
    }
    // Each saves its last cursor as it ends, which needs no connection.
    await Promise.all([this.disconnect(), ...followed.map((entry) => entry.running)])
    this.followed.clear()
  }

  private async restart(which: (followed: Followed) => boolean, jitterMs: number): Promise<void> {
    const restarting = [...this.followed.values()].filter(which)
    for (const followed of restarting) {
      followed.stopping.abort()
    }
    await Promise.all([this.disconnect(), ...restarting.map((followed) => followed.running)])
    for (const followed of restarting) {
      if (!this.stopped && this.followed.get(followed.receiver.sub.subId) === followed) {
        this.start(followed, this.deps.random() * jitterMs)
      }
    }
  }

  private start(followed: Followed, delayMs: number): void {
    followed.stopping.abort()
    followed.parked = false
    followed.stopping = new AbortController()
    const { signal } = followed.stopping
    followed.running = followed.running
      .then(() => this.run(followed, signal, delayMs))
      .catch((error: unknown) =>
        console.warn('[mcp-events] a subscription failed:', mcpEventErrorCategory(error))
      )
  }

  private async run(followed: Followed, signal: AbortSignal, delayMs: number): Promise<void> {
    await pauseUnlessAborted(delayMs, signal)
    let failures = 0
    while (!signal.aborted) {
      if (this.unsupportedUntil > this.deps.now()) {
        // Known from an earlier run, or found out by another subscription while this one waited.
        this.deps.onStanding(followed.receiver.sub.subId, 'unsupported', this.lastError)
        return
      }
      const startedAt = this.deps.now()
      const failure = await followed.receiver.receive(this.connection().session(), signal, () =>
        this.accepted(followed)
      )
      if (signal.aborted) {
        return
      }
      if (this.deps.now() - startedAt >= this.deps.timing.stableMs) {
        failures = 0
      }
      if (mcpEventFailurePasses(failure)) {
        const asked = failure.kind === 'transient' ? failure.retryAfterMs : undefined
        const wait = mcpEventRetryDelayMs(this.deps.timing, failures, asked, this.deps.random)
        failures += 1
        await pauseUnlessAborted(wait, signal)
      } else if (
        failure.kind === 'cursor_invalid' &&
        followed.receiver.startFromNow(this.deps.timing.cursorResetWindowMs)
      ) {
        continue
      } else {
        await this.leaveStopped(followed, failure)
        return
      }
    }
  }

  private accepted({ receiver }: Followed): void {
    this.limits.forgetRefreshes()
    this.deps.onStanding(receiver.sub.subId, 'active', null)
  }

  private async leaveStopped(followed: Followed, failure: McpEventLastingFailure): Promise<void> {
    const { subId } = followed.receiver.sub
    const message = failure.message.slice(0, MESSAGE_LIMIT)
    if (failure.kind === 'unsupported') {
      this.leaveAloneUntil(this.deps.now() + this.deps.timing.reprobeMs)
      await this.note({ supported: false, listedAt: this.deps.now(), error: message })
      this.deps.onStanding(subId, 'unsupported', message)
      return
    }
    // A cursor refused twice running is the server refusing the subscription.
    const state = failure.kind === 'cursor_invalid' ? 'forbidden' : failure.kind
    followed.parked = true
    await this.deps
      .store()
      .settle(subId, state, message)
      .catch((error: unknown) =>
        console.warn(
          '[mcp-events] a stopped subscription was not saved:',
          mcpEventErrorCategory(error)
        )
      )
    this.deps.onStanding(subId, state, message)
  }

  private leaveAloneUntil(at: number): void {
    this.unsupportedUntil = at
    clearTimeout(this.reprobe)
    this.reprobe = setTimeout(
      () => {
        this.unsupportedUntil = 0
        void this.restart((followed) => !followed.parked, 0)
      },
      Math.max(0, at - this.deps.now())
    )
    this.reprobe.unref?.()
  }

  private connection(): McpEventLink {
    this.link ??= new McpEventLink({
      open: (signal) =>
        this.deps.openSession({
          source: this.source,
          resolve: this.deps.resolve,
          limits: this.limits,
          signal,
          clientVersion: this.deps.clientVersion,
          pollIntervalFloorMs: this.deps.timing.pollIntervalFloorMs,
          now: this.deps.now
        }),
      onConnected: () =>
        void this.note({ supported: true, listedAt: this.deps.now(), error: null }),
      onUnreachable: (message) => {
        const error = message.slice(0, MESSAGE_LIMIT)
        if (error !== this.lastError) {
          void this.note({ supported: null, error })
        }
      },
      timing: this.deps.timing,
      random: this.deps.random
    })
    return this.link
  }

  private async disconnect(): Promise<void> {
    const { link } = this
    this.link = null
    await link?.close()
  }

  private async note(found: Parameters<McpEventStoreRemote['noteSource']>[1]): Promise<void> {
    this.lastError = found.error
    await this.deps
      .store()
      .noteSource(this.source.sourceId, found)
      .catch((error: unknown) =>
        console.warn('[mcp-events] a source’s state was not saved:', mcpEventErrorCategory(error))
      )
  }
}
