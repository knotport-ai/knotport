// Singleton manager for the `knotport-guard proxy` zero-knowledge egress & credential-injection daemon.
import type { ChildProcess } from 'node:child_process'
import {
  controlAllowDomain,
  controlDenyDomain,
  controlHealth,
  controlRegisterSecretRule,
  controlRevokeBotRules,
  controlRevokeSecretRule,
  extractBlockedEvents,
  extractStringList,
  sendControlSocketCommand,
  type EgressBlockedDomainEvent,
  type EgressDomainAllowScope,
  type EgressProxyEnv,
  type EgressProxyHealth,
  type EgressProxyStartOptions,
  type EgressProxyStatus,
  type EgressSecretRuleInput
} from './egress-proxy-control'
import {
  registerEgressProxyExitCleanup,
  spawnEgressProxyProcess,
  stopEgressProxyProcess,
  type SocketIdentity
} from './egress-proxy-process'
import { EgressBlockedEventPoller } from './egress-proxy-event-poller'

export type {
  EgressBlockedDomainEvent,
  EgressDomainAllowScope,
  EgressProxyEnv,
  EgressProxyHealth,
  EgressProxyStartOptions,
  EgressProxyStatus,
  EgressSecretRuleInput
}

const DEFAULT_NO_PROXY = 'localhost,127.0.0.1,::1'

export class KnotportEgressProxyDaemon {
  private child: ChildProcess | null = null
  private port: number | null = null
  private pid: number | null = null
  private controlSocketPath: string | null = null
  private controlSocketIdentity: SocketIdentity | null = null
  private unavailableReason: string | undefined
  private startPromise: Promise<EgressProxyStatus> | null = null
  private shutdownPromise: Promise<void> | null = null
  private lifecycleEpoch = 0
  private exitHookRegistered = false
  private readonly eventPoller = new EgressBlockedEventPoller(
    () => this.isRunning(),
    () => this.listBlockedEvents()
  )

  isRunning(): boolean {
    return this.child !== null && this.port !== null && this.controlSocketPath !== null
  }

  getPort(): number | null {
    return this.port
  }

  getPid(): number | null {
    return this.pid
  }

  getControlSocketPath(): string | null {
    return this.controlSocketPath
  }

  /** Returns proxy environment variables for sandboxed child processes, or `{}` when stopped. */
  getProxyEnv(): Partial<EgressProxyEnv> {
    if (!this.isRunning() || this.port === null) {
      return {}
    }
    const proxyUrl = `http://127.0.0.1:${this.port}`
    return { HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, NO_PROXY: DEFAULT_NO_PROXY }
  }

  onBlockedDomain(listener: (event: EgressBlockedDomainEvent) => void): () => void {
    return this.eventPoller.subscribe(listener)
  }

  async start(options: EgressProxyStartOptions = {}): Promise<EgressProxyStatus> {
    if (this.isRunning()) {
      return this.getStatus()
    }
    if (this.startPromise) {
      return this.startPromise
    }
    this.startPromise = this.startInternal(options).finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  private async startInternal(options: EgressProxyStartOptions): Promise<EgressProxyStatus> {
    const epoch = this.lifecycleEpoch
    const launched = await spawnEgressProxyProcess(options)
    if (!launched.ok) {
      if (this.lifecycleEpoch === epoch) {
        this.unavailableReason = launched.reason
      }
      return this.stoppedStatus()
    }
    const { child, port, pid, controlSocketPath, socketIdentity } = launched.spawned
    // If shutdown() raced with spawn, terminate the newly spawned daemon immediately so it cannot leak.
    if (this.lifecycleEpoch !== epoch) {
      await stopEgressProxyProcess(child, controlSocketPath, socketIdentity)
      return this.stoppedStatus()
    }
    this.child = child
    this.port = port
    this.pid = pid
    this.controlSocketPath = controlSocketPath
    this.controlSocketIdentity = socketIdentity
    this.unavailableReason = undefined
    child.once('exit', () => {
      if (this.child === child) {
        this.resetState()
      }
    })
    this.ensureProcessExitHook()
    this.eventPoller.configureInterval(options.pollIntervalMs)
    return this.getStatus()
  }

  private ensureProcessExitHook(): void {
    if (this.exitHookRegistered) {
      return
    }
    this.exitHookRegistered = true
    registerEgressProxyExitCleanup(() => ({
      child: this.child,
      socketPath: this.controlSocketPath
    }))
  }

  isPollingScheduled(): boolean {
    return this.eventPoller.isScheduled()
  }

  getSeenBlockedEventCount(): number {
    return this.eventPoller.seenCount
  }

  private resetState(): void {
    this.eventPoller.stop()
    this.child = null
    this.port = null
    this.pid = null
    this.controlSocketPath = null
    this.controlSocketIdentity = null
  }

  private stoppedStatus(): EgressProxyStatus {
    return {
      running: false,
      port: null,
      pid: null,
      controlSocket: null,
      allowedDomains: [],
      recentBlockedEvents: [],
      ruleCount: 0,
      ...(this.unavailableReason ? { unavailableReason: this.unavailableReason } : {})
    }
  }

  private activeSocket(): string | null {
    return this.isRunning() ? this.controlSocketPath : null
  }

  async health(): Promise<EgressProxyHealth | null> {
    const socket = this.activeSocket()
    return socket ? controlHealth(socket, this.port ?? 0, this.pid ?? 0) : null
  }

  async getStatus(): Promise<EgressProxyStatus> {
    if (!this.isRunning()) {
      return this.stoppedStatus()
    }
    try {
      const [health, recentBlockedEvents] = await Promise.all([
        this.health(),
        this.listBlockedEvents()
      ])
      if (!health) {
        return this.stoppedStatus()
      }
      return {
        running: true,
        port: health.port,
        pid: health.pid,
        controlSocket: this.controlSocketPath,
        allowedDomains: health.allowedDomains,
        recentBlockedEvents,
        ruleCount: health.ruleCount
      }
    } catch {
      return this.stoppedStatus()
    }
  }

  async setAllowedDomains(domains: readonly string[]): Promise<string[]> {
    const socket = this.activeSocket()
    if (!socket) {
      return []
    }
    const resp = await sendControlSocketCommand(socket, {
      op: 'set_allowed_domains',
      domains: [...domains]
    })
    return extractStringList(resp.allowedDomains)
  }

  async allowDomain(
    domain: string,
    scope: EgressDomainAllowScope = 'once',
    botId?: string
  ): Promise<{
    ok: boolean
    domain: string
    scope: EgressDomainAllowScope
    allowedDomains: string[]
  }> {
    const socket = this.activeSocket()
    return socket
      ? controlAllowDomain(socket, domain, scope, botId)
      : { ok: false, domain, scope, allowedDomains: [] }
  }

  async denyDomain(input: {
    eventId?: string
    domain?: string
  }): Promise<{ ok: boolean; removed: number }> {
    const socket = this.activeSocket()
    return socket ? controlDenyDomain(socket, input) : { ok: false, removed: 0 }
  }

  async registerSecretRule(
    rule: EgressSecretRuleInput
  ): Promise<{ ok: boolean; id: string; ruleCount: number }> {
    const socket = this.activeSocket()
    return socket
      ? controlRegisterSecretRule(socket, rule)
      : { ok: false, id: rule.id, ruleCount: 0 }
  }

  async revokeSecretRule(id: string): Promise<{ ok: boolean; removed: number; ruleCount: number }> {
    const socket = this.activeSocket()
    return socket ? controlRevokeSecretRule(socket, id) : { ok: false, removed: 0, ruleCount: 0 }
  }

  async revokeBotRules(
    botId: string
  ): Promise<{ ok: boolean; botId: string; removed: number; ruleCount: number }> {
    const socket = this.activeSocket()
    return socket
      ? controlRevokeBotRules(socket, botId)
      : { ok: false, botId, removed: 0, ruleCount: 0 }
  }

  async listBlockedEvents(): Promise<EgressBlockedDomainEvent[]> {
    const socket = this.activeSocket()
    if (!socket) {
      return []
    }
    const resp = await sendControlSocketCommand(socket, { op: 'list_blocked_events' })
    return extractBlockedEvents(resp.events)
  }

  pollBlockedEventsNow(): Promise<EgressBlockedDomainEvent[]> {
    return this.eventPoller.pollNow()
  }

  shutdown(): Promise<void> {
    this.lifecycleEpoch += 1
    this.eventPoller.stop()
    this.eventPoller.clearSeen()
    if (this.shutdownPromise) {
      return this.shutdownPromise
    }
    const child = this.child
    const socketPath = this.controlSocketPath
    const socketIdentity = this.controlSocketIdentity
    const inFlightStart = this.startPromise
    this.resetState()
    if (!child && !socketPath && !inFlightStart) {
      return Promise.resolve()
    }
    this.shutdownPromise = (async () => {
      await Promise.all([
        stopEgressProxyProcess(child, socketPath, socketIdentity),
        inFlightStart?.catch(() => undefined)
      ])
    })().finally(() => {
      this.shutdownPromise = null
    })
    return this.shutdownPromise
  }
}

let sharedDaemon: KnotportEgressProxyDaemon | null = null

export function getEgressProxyDaemon(): KnotportEgressProxyDaemon {
  sharedDaemon ??= new KnotportEgressProxyDaemon()
  return sharedDaemon
}

export function peekEgressProxyDaemon(): KnotportEgressProxyDaemon | null {
  return sharedDaemon
}

export function startEgressProxyDaemonInBackground(
  userDataDir: string,
  registerCleanup: (cleanup: () => void) => void
): void {
  registerCleanup(() => {
    void shutdownEgressProxyDaemonIfRunning()
  })
  void getEgressProxyDaemon()
    .start({ userDataDir })
    .catch((error) => console.warn('[security] Failed to start egress proxy daemon:', error))
}

export async function shutdownEgressProxyDaemonIfRunning(): Promise<void> {
  await sharedDaemon?.shutdown()
}

export function _setEgressProxyDaemonForTests(daemon: KnotportEgressProxyDaemon | null): void {
  sharedDaemon = daemon
}
