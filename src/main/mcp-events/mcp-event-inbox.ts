// The host's event inbox. A consumer acquires a subscription and is handed each event once it is
// stored, from where it left off; the last one to release it ends it. Everything is done for a
// sign-in: whoever knows a server's says so in each run, and until then, and after it has ended, there
// is no connection to that server and nothing of it is read.
import type { McpEventConnectionResolver } from './mcp-event-connection'
import { McpEventConsumers, type McpEventConsumer } from './mcp-event-consumers'
import { mcpEventErrorCategory } from './mcp-event-failure'
import { keepMcpEventHouse } from './mcp-event-housekeeping'
import { mcpEventSubscriptionId } from './mcp-event-identity'
import type { McpEventAcquire, McpEventLease } from './mcp-event-lease'
import type { OpenMcpEventSession } from './mcp-event-session'
import { McpEventSourceRunner, type McpEventStanding } from './mcp-event-source-runner'
import type { McpEventStoreRemote } from './mcp-event-store-ops'
import { MCP_EVENT_TIMING, type McpEventTiming } from './mcp-event-timing'
import type {
  McpEventDeliveryMode,
  McpEventServerKey,
  McpEventSource,
  McpEventSourceChange,
  McpEventSourceKind,
  McpEventSourceRef,
  McpEventSubscription,
  McpEventSubscriptionSummary
} from './mcp-event-types'

export type McpEventInboxDeps = {
  store: () => McpEventStoreRemote
  openSession: OpenMcpEventSession
  clientVersion: () => string
  timing?: McpEventTiming
  now?: () => number
  random?: () => number
}

type Held = {
  source: McpEventSource
  delivery: McpEventDeliveryMode | undefined
  consumerIds: Set<string>
  /** What its consumers were last told, for one that joins later. */
  standing: [McpEventStanding, string | null] | null
}

function serverIdOf({ kind, serverId }: McpEventServerKey): string {
  return JSON.stringify([kind, serverId])
}

export class McpEventInbox {
  private readonly timing: McpEventTiming
  private readonly now: () => number
  private readonly random: () => number
  private readonly consumers: McpEventConsumers
  private readonly resolvers = new Map<McpEventSourceKind, McpEventConnectionResolver>()
  /** The sign-in each server has now. The store checks it too, but only once a call gets there. */
  private readonly signedIn = new Map<string, McpEventSource>()
  private readonly held = new Map<string, Held>()
  private readonly runners = new Map<string, McpEventSourceRunner>()
  /** Changes to what is held run one at a time. */
  private lane: Promise<unknown> = Promise.resolve()
  private begun: Promise<void> | null = null
  private endHousekeeping: (() => void) | null = null
  private stopped = false

  constructor(private readonly deps: McpEventInboxDeps) {
    this.timing = deps.timing ?? MCP_EVENT_TIMING
    this.now = deps.now ?? Date.now
    this.random = deps.random ?? Math.random
    this.consumers = new McpEventConsumers({
      store: deps.store,
      timing: this.timing,
      now: this.now,
      random: this.random
    })
  }

  /** Whoever owns a kind of server's sign-in says how its sources are reached. */
  connectWith(kind: McpEventSourceKind, resolve: McpEventConnectionResolver): void {
    this.resolvers.set(kind, resolve)
  }

  /** Makes this the account a server is used as, or none after a sign-out, and returns its source; a
   *  new one is off until the Owner switches it on. The sign-in before it ends at once: no request
   *  goes out for it and no consumer is handed anything more. Its rows and cursors stay apart, for
   *  its return, and what it had acquired is acquired again then. */
  usePrincipal(
    server: McpEventServerKey,
    principalKey: string | null
  ): Promise<McpEventSource | null> {
    const ending = this.endOtherSignIn(server, principalKey)
    return this.inLane(async () => {
      // Again here: a sign-in this one overtook may have landed since.
      await Promise.all([ending, this.endOtherSignIn(server, principalKey)])
      if (this.stopped || (principalKey === null && !this.begun)) {
        // A run in which nobody has signed in has nothing to sign out of, and makes no file for it.
        return null
      }
      await this.begin()
      const source = await this.deps.store().usePrincipal(server, principalKey, this.now())
      if (source) {
        this.signedIn.set(serverIdOf(server), source)
      }
      return source
    })
  }

  /** The servers someone is signed in to. */
  sources(): Promise<McpEventSource[]> {
    return this.inLane(async () => (this.begun ? this.deps.store().sources() : []))
  }

  subscriptions(source: McpEventSourceRef): Promise<McpEventSubscriptionSummary[]> {
    return this.inLane(async () =>
      this.isSignedIn(source) ? this.deps.store().subscriptions(source) : []
    )
  }

  /** The Owner's switch. Off ends its connection and forgets its place. */
  setSourceEnabled(ref: McpEventSourceRef, enabled: boolean): Promise<void> {
    return this.inLane(async () => {
      this.requireSignedIn(ref)
      if (!enabled) {
        await this.endRunner(ref.sourceId)
      }
      const source = await this.deps.store().setSourceEnabled(ref, enabled)
      if (!source) {
        return
      }
      for (const [subId, held] of this.held) {
        if (held.source.sourceId === source.sourceId) {
          held.source = source
          this.run(held, await this.deps.store().subscription(ref, subId))
        }
      }
    })
  }

  /** Everything stopped there is tried again. A server without events is still left alone for its day,
   *  unless it is the server that changed. */
  sourceChanged(source: McpEventSourceRef, what: McpEventSourceChange): Promise<void> {
    return this.inLane(async () => {
      this.requireSignedIn(source)
      await this.deps.store().sourceChanged(source.sourceId, what)
      await this.runners.get(source.sourceId)?.retry(what)
    })
  }

  acquire(request: McpEventAcquire): Promise<McpEventLease> {
    return this.inLane(async () => {
      this.requireSignedIn(request.source)
      const source = await this.deps.store().source(request.source)
      if (!source) {
        throw new Error('This host has no such event source.')
      }
      this.keepHouse()
      const args = request.arguments ?? {}
      const subId = mcpEventSubscriptionId(source, request.eventName, args)
      const held = this.held.get(subId) ?? {
        source,
        delivery: request.delivery,
        consumerIds: new Set<string>(),
        standing: null
      }
      const consumerIds = new Set(held.consumerIds).add(request.consumerId)
      const sub = await this.deps.store().hold(
        {
          subId,
          source: request.source,
          eventName: request.eventName,
          arguments: args,
          maxAgeMs: request.maxAgeMs ?? null,
          consumerId: request.consumerId,
          refCount: consumerIds.size
        },
        this.now()
      )
      // The sign-in, or the run, may have ended while the store answered.
      this.requireSignedIn(request.source)
      if (!sub) {
        throw new Error('This event source has no such subscription.')
      }
      held.consumerIds = consumerIds
      this.held.set(subId, held)
      this.consumers.add(request.source, subId, request)
      if (held.standing) {
        request.onStanding?.(...held.standing)
      }
      this.run(held, sub)
      // Rows stored before a crash or quit that this consumer never saw.
      this.consumers.dispatchToConsumers(subId)
      return { subId, release: () => this.release(subId, request) }
    })
  }

  /** Hands the subscription's consumers what they have not handled yet. */
  dispatchToConsumers(subId: string): void {
    this.consumers.dispatchToConsumers(subId)
  }

  /** Saves every cursor that moved while nothing arrived. */
  async saveCursors(): Promise<void> {
    await Promise.all([...this.runners.values()].map((runner) => runner.saveCursors()))
  }

  /** Ends every connection and saves each place, for the next start to go on from. */
  async stop(): Promise<void> {
    this.stopped = true
    const handedOver = this.consumers.stop()
    await this.inLane(async () => {
      this.endHousekeeping?.()
      await Promise.all([
        handedOver,
        ...[...this.runners.keys()].map((sourceId) => this.endRunner(sourceId))
      ])
      this.held.clear()
      this.signedIn.clear()
    })
  }

  private isSignedIn({ sourceId, generation }: McpEventSourceRef): boolean {
    return [...this.signedIn.values()].some(
      (source) => source.sourceId === sourceId && source.generation === generation
    )
  }

  private requireSignedIn(ref: McpEventSourceRef): void {
    if (this.stopped) {
      throw new Error('The event inbox has stopped.')
    }
    if (!this.isSignedIn(ref)) {
      throw new Error('The sign-in this event source was for has ended.')
    }
  }

  /** All of it before the first wait, so nothing already under way gets past the end of a sign-in. */
  private async endOtherSignIn(
    server: McpEventServerKey,
    principalKey: string | null
  ): Promise<void> {
    const serverId = serverIdOf(server)
    const source = this.signedIn.get(serverId)
    if (!source || source.principalKey === principalKey) {
      return
    }
    this.signedIn.delete(serverId)
    for (const [subId, held] of this.held) {
      if (held.source.sourceId === source.sourceId) {
        this.consumers.removeAll(subId)
        this.held.delete(subId)
      }
    }
    await this.endRunner(source.sourceId)
  }

  private release(subId: string, consumer: McpEventConsumer): Promise<void> {
    return this.inLane(async () => {
      const held = this.held.get(subId)
      // Taken over by a later consumer of the same id, or already ended with its sign-in.
      if (!held || !this.consumers.holds(subId, consumer)) {
        return
      }
      const { consumerId } = consumer
      this.consumers.remove(subId, consumerId)
      held.consumerIds.delete(consumerId)
      if (held.consumerIds.size === 0) {
        this.held.delete(subId)
        await this.runners.get(held.source.sourceId)?.unfollow(subId)
      }
      const sub = await this.deps
        .store()
        .letGo(held.source, consumerId, subId, held.consumerIds.size, this.now())
      if (this.held.get(subId) === held) {
        // Without this consumer it may not have to reach back as far.
        this.run(held, sub)
      }
    })
  }

  private run(held: Held, sub: McpEventSubscription | null): void {
    const { source } = held
    const resolve = this.resolvers.get(source.kind)
    if (this.stopped || !sub || !source.enabled || !resolve || !this.isSignedIn(source)) {
      return
    }
    let runner = this.runners.get(source.sourceId)
    if (!runner) {
      runner = new McpEventSourceRunner(source, {
        store: this.deps.store,
        openSession: this.deps.openSession,
        resolve,
        clientVersion: this.deps.clientVersion(),
        timing: this.timing,
        now: this.now,
        random: this.random,
        onRows: (subId) => this.consumers.dispatchToConsumers(subId),
        onStanding: (subId, standing, message) => {
          const running = this.held.get(subId)
          if (running) {
            running.standing = [standing, message]
          }
          this.consumers.standing(subId, standing, message)
        }
      })
      this.runners.set(source.sourceId, runner)
    }
    runner.follow(sub, held.delivery)
  }

  private async endRunner(sourceId: string): Promise<void> {
    const runner = this.runners.get(sourceId)
    this.runners.delete(sourceId)
    await runner?.stop()
  }

  /** The first sign-in of a run starts it. */
  private begin(): Promise<void> {
    this.begun ??= this.deps
      .store()
      .beginRun(this.now())
      .catch((error: unknown) => {
        this.begun = null
        throw error
      })
    return this.begun
  }

  /** From the first subscription on. */
  private keepHouse(): void {
    this.endHousekeeping ??= keepMcpEventHouse({
      timing: this.timing,
      now: this.now,
      saveCursors: () => void this.saveCursors(),
      tidy: () =>
        void this.deps
          .store()
          .tidy(this.now())
          .catch((error: unknown) =>
            console.warn('[mcp-events] old events were not removed:', mcpEventErrorCategory(error))
          ),
      reconnect: () => {
        for (const runner of this.runners.values()) {
          void runner.reconnect()
        }
      }
    })
  }

  private inLane<T>(change: () => Promise<T>): Promise<T> {
    const done = this.lane.then(change)
    this.lane = done.catch(() => undefined)
    return done
  }
}
