import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionAdapter as Adapter } from './structured-agent-session-adapter'
import type { StructuredAgentSessionAcquisitionReceipt } from '../startup/structured-agent-session-startup-attempt-contract'
import type {
  StructuredAgentRegistration,
  StructuredAgentRegistry
} from './structured-agent-registry'
import {
  acknowledgeSessionRouteRelease,
  type SessionRoute
} from './structured-agent-session-acquisition-route'

export abstract class StructuredAgentSessionAdapterRoutes {
  protected readonly routes = new Map<string, SessionRoute>()
  protected allAdaptersClosed = false
  private closePromise: Promise<void> | null = null

  constructor(
    protected readonly agents: StructuredAgentRegistry,
    protected readonly closeAdapters: () => Promise<void>
  ) {}

  supportsCreate = (location: AgentSessionExecutionLocation, agent: string): boolean => {
    const adapter = this.agents.registration(agent)?.adapter
    return adapter?.supportsLocation?.(location) ?? false
  }

  supportsLocation = (location: AgentSessionExecutionLocation): boolean =>
    this.adapters().some((adapter) => adapter.supportsLocation?.(location) ?? false)

  hasOwnedAcquisition = (sessionId: string): boolean => {
    const route = this.routes.get(sessionId)
    return (
      ((route?.state === 'stopped' || route?.state === 'kill-delivered') && !!route.acquisition) ||
      route?.registration.adapter.hasOwnedAcquisition?.(sessionId) === true
    )
  }

  stoppedAcquisition = (sessionId: string) => {
    const route = this.routes.get(sessionId)
    return route?.state === 'stopped' || route?.state === 'kill-delivered'
      ? route.acquisition
      : undefined
  }

  async closeAll(): Promise<void> {
    if (this.allAdaptersClosed) {
      return
    }
    if (this.closePromise) {
      return this.closePromise
    }
    this.closePromise = (async () => {
      try {
        await this.closeAdapters()
        // Preserve per-session shutdown proof; an empty map cannot distinguish stopped from unseen sessions.
        for (const route of this.routes.values()) {
          route.state = 'stopped'
        }
        this.allAdaptersClosed = true
      } finally {
        this.closePromise = null
      }
    })()
    return this.closePromise
  }

  /** Retain stop receipts until durable ownership is released. */
  acknowledgeSessionRelease = (
    sessionId: string,
    acquisition?: StructuredAgentSessionAcquisitionReceipt
  ): void =>
    acknowledgeSessionRouteRelease(this.routes, this.stoppedAcquisition, sessionId, acquisition)

  protected owner(sessionId: string): Adapter {
    const adapter = this.liveOwnerOrNull(sessionId)
    if (!adapter) {
      throw new Error(`no live structured adapter owns ${sessionId}`)
    }
    return adapter
  }

  protected capabilityOwner(sessionId: string, agent?: string): StructuredAgentRegistration | null {
    const route = this.routes.get(sessionId)
    const live = route?.state === 'live' ? route.registration : null
    return live ?? (agent ? this.agents.registration(agent) : null)
  }

  protected liveOwnerOrNull(sessionId: string): Adapter | null {
    const route = this.routes.get(sessionId)
    return route?.state === 'live' ? route.registration.adapter : null
  }

  protected requireAgent(identity: { agent: string }): StructuredAgentRegistration {
    const registration = this.agents.registration(identity.agent)
    if (!registration) {
      throw new Error(`structured sessions do not support ${identity.agent}`)
    }
    return registration
  }

  protected adapters = (): Adapter[] => this.agents.registrations().map((r) => r.adapter)
}
