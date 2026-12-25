import { setTimeout as wait } from 'node:timers/promises'
import type {
  GatewayAttention,
  GatewayCursor,
  GatewayEventFrame,
  GatewaySnapshot
} from '../../../shared/gateway/gateway-v1'
import type { GatewayFact } from './gateway-shadow-facts'

const scopes = [
  'sharedBotApprovals',
  'botItems',
  'structuredPrompts',
  'orchestration',
  'botChats'
] as const
export type GatewayShadowScope = (typeof scopes)[number]

export type GatewayInformation = Extract<GatewayAttention, { kind: 'information' }> & {
  origin?: { kind: 'session' | 'pane'; id: string }
}

export type GatewayShadowReader = {
  snapshot: () => Promise<GatewaySnapshot>
  events: (after: GatewayCursor, signal?: AbortSignal) => AsyncIterable<GatewayEventFrame>
}

type Awaitable<T> = T | Promise<T>

type GatewayShadowPersistence = {
  reconcile: (
    scope: GatewayShadowScope,
    facts: readonly GatewayFact[],
    audience: string | null
  ) => Awaitable<void>
  recordInformation: (attention: GatewayInformation, audience: string | null) => Awaitable<void>
  snapshot: () => Awaitable<GatewaySnapshot>
  eventsAfter: (after: GatewayCursor) => Awaitable<GatewayEventFrame[]>
  close: () => void
}

type SourceReader = () => readonly GatewayFact[] | Promise<readonly GatewayFact[] | null> | null

export class GatewayShadow implements GatewayShadowReader {
  private stopped = false
  private requestedScopes = new Set<GatewayShadowScope>()
  private refreshJob: Promise<void> | undefined
  private readonly stopSignal = new AbortController()
  private readonly news = new Map<
    string,
    { attention: GatewayInformation; audience: string | null }
  >()

  constructor(
    private readonly store: GatewayShadowPersistence,
    private readonly sources: Readonly<Record<GatewayShadowScope, SourceReader>>,
    private readonly onError: () => void,
    private readonly audience: () => string | null = () => null
  ) {}

  recordInformation(attention: GatewayInformation): void {
    if (!this.stopped && this.news.size < 256 && !this.news.has(attention.id)) {
      this.news.set(attention.id, { attention, audience: this.audience() })
    }
  }

  refresh(scope?: GatewayShadowScope): Promise<void> {
    if (this.stopped) {
      return Promise.resolve()
    }
    for (const requested of scope ? [scope] : scopes) {
      this.requestedScopes.add(requested)
    }
    this.refreshJob ??= this.drain().finally(() => {
      this.refreshJob = undefined
      return this.requestedScopes.size > 0 && !this.stopped ? this.refresh() : undefined
    })
    return this.refreshJob
  }

  private async drain(): Promise<void> {
    while (!this.stopped && this.requestedScopes.size > 0) {
      const requested = this.requestedScopes
      this.requestedScopes = new Set()
      await this.flushInformation()
      await this.reconcile(requested)
    }
  }

  private async reconcile(requested: ReadonlySet<GatewayShadowScope>): Promise<void> {
    for (const scope of scopes) {
      if (this.stopped) {
        return
      }
      if (!requested.has(scope)) {
        continue
      }
      try {
        const audience = this.audience()
        const facts = await this.sources[scope]()
        if (this.stopped) {
          return
        }
        if (facts !== null && audience === this.audience()) {
          await this.store.reconcile(scope, facts, audience)
        }
      } catch {
        this.onError()
      }
    }
  }

  private async flushInformation(): Promise<void> {
    for (const [id, { attention, audience }] of this.news) {
      if (this.stopped) {
        return
      }
      try {
        await this.store.recordInformation(attention, audience)
        this.news.delete(id)
      } catch {
        this.onError()
        break
      }
    }
  }

  async snapshot(): Promise<GatewaySnapshot> {
    return this.store.snapshot()
  }

  async *events(after: GatewayCursor, signal?: AbortSignal): AsyncGenerator<GatewayEventFrame> {
    const stop = signal ? AbortSignal.any([signal, this.stopSignal.signal]) : this.stopSignal.signal
    let cursor = after
    while (!stop.aborted) {
      let frames: GatewayEventFrame[]
      try {
        frames = await this.store.eventsAfter(cursor)
      } catch (error) {
        if (stop.aborted) {
          return
        }
        throw error
      }
      for (const frame of frames) {
        if (stop.aborted) {
          return
        }
        yield frame
        if (frame.type === 'reset') {
          return
        }
        const { schemaVersion, sourceGatewayId, sequence } = frame.event
        cursor = { schemaVersion, sourceGatewayId, sequence }
      }
      if (frames.length === 0) {
        try {
          await wait(250, undefined, { signal: stop })
        } catch (error) {
          if (!stop.aborted) {
            throw error
          }
        }
      }
    }
  }

  stop(): void {
    if (!this.stopped) {
      this.stopped = true
      this.stopSignal.abort()
      this.news.clear()
      this.store.close()
    }
  }
}
