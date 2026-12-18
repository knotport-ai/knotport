import { journalItemProvider } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { UsageLimitSweepDeps } from './structured-agent-session-host-background'
import {
  switchFreeIdentity as attemptIdentity,
  type HostUsageLimitCut
} from './structured-agent-session-usage-limit-chain'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import { UsageLimitProviderTracker } from './structured-agent-session-usage-limit-providers'
import { UsageLimitAccountHolds } from './structured-agent-session-usage-limit-account-hold'
import { UsageLimitColdCuts } from './structured-agent-session-usage-limit-cold-cuts'
import type {
  UsageLimitContinueSendCut as Cut,
  UsageLimitTrackedAttempt as Attempt
} from './structured-agent-session-usage-limit-send'
import {
  isUsageLimitChatOpen,
  readCleanupUsageLimitWaitForController,
  resolvePublishedUsageLimitState,
  usageLimitCutContinuable,
  usageLimitCutDisposition,
  type UsageLimitCutDisposition
} from './structured-agent-session-usage-limit-disposition'

export abstract class UsageLimitDisposition {
  protected disposed = false
  protected readonly attempts = new Map<string, Attempt>()
  protected readonly cancelling = new Set<string>()
  protected readonly holds: UsageLimitAccountHolds
  protected readonly cold: UsageLimitColdCuts
  protected shown = new Set<string>()
  protected readonly limitedProviders: UsageLimitProviderTracker
  protected readonly told = new Set<(sessionId?: string) => void>()

  /** A chat's (or, with none named, every chat's) continue may have ended without a status publish:
   *  the setting turned, or the chat closed. */
  onDispositionChange(listener: (sessionId?: string) => void): () => void {
    this.told.add(listener)
    return () => this.told.delete(listener)
  }

  constructor(protected readonly deps: UsageLimitSweepDeps) {
    this.holds = new UsageLimitAccountHolds(deps.agentHasOpenWork)
    const switchReset = (id: string, cut: HostUsageLimitCut) => this.holds.withSwitchReset(id, cut)
    this.cold = new UsageLimitColdCuts({ ...deps, logger: deps.host.logger, switchReset })
    this.limitedProviders = new UsageLimitProviderTracker(
      deps.host.usageLimitAutoContinue?.setUsageLimitedProviders
    )
  }

  protected enabled = (): boolean => this.deps.host.usageLimitAutoContinue?.isEnabled() === true

  private isCutSupersededByProviderSwitch(id: string, read: HostUsageLimitCut | null): boolean {
    if (!read) {
      return false
    }
    const record = this.deps.host.store.getRecord(id)
    if (!record) {
      return false
    }
    const source = journalItemProvider(read.turnItemId)
    if (source && source !== record.provider) {
      return true
    }
    if (read.fence === undefined) {
      return false
    }
    const latestSwitch = record.committedProviderSwitches?.at(-1)
    if (
      latestSwitch &&
      latestSwitch.fence > read.fence &&
      latestSwitch.toProvider !== latestSwitch.fromProvider
    ) {
      return true
    }
    return Boolean(
      record.providerHandoff &&
      record.providerHandoff.fromProvider !== record.provider &&
      record.lease.runtimeFence > read.fence
    )
  }

  private isCutStillBlocked(id: string, read: HostUsageLimitCut | null): boolean {
    if (!read || this.isCutSupersededByProviderSwitch(id, read)) {
      return false
    }
    const cut = this.holds.withSwitchReset(id, read)
    if (cut.resetsAt === undefined) {
      return true
    }
    const now = this.deps.now()
    const hold = this.holds.verdict(id, { ...cut, resetsAt: cut.resetsAt }, now)
    return hold.unknownReset || hold.resetsAt > now
  }

  protected noteLimitedCut(id: string, read: HostUsageLimitCut | null): void {
    if (!this.disposed) {
      this.limitedProviders.noteCut(id, this.isCutStillBlocked(id, read), this.deps.host.store)
    }
  }

  /** An opened chat reads its cut from the loaded journal; its hold stays until it is hidden. */
  forget = (id: string): void => this.cold.forget(id)

  /** Drops what the sweep keeps for chats no longer open. */
  protected retainShown(visible: readonly string[]): void {
    const shown = new Set(visible)
    // A closed chat has no status publish when it never loaded: say its continue ended here.
    const closed = [...this.shown].filter((id) => !shown.has(id))
    this.shown = shown
    closed.forEach((id) => this.told.forEach((listener) => listener(id)))
    for (const id of [...this.attempts.keys()].filter((id) => !shown.has(id))) {
      this.attempts.delete(id)
    }
    this.limitedProviders.retain(shown)
    this.cold.retain(shown)
    this.holds.retain(shown)
  }

  readState = (
    id: string,
    read: HostUsageLimitCut | null
  ): AgentSessionStatusSummary['usageLimitContinue'] => {
    const activeRead = this.isCutSupersededByProviderSwitch(id, read) ? null : read
    this.noteLimitedCut(id, activeRead)
    const cut = activeRead && this.holds.withSwitchReset(id, activeRead)
    // A cut Knotport can never continue shows only the manual actions, whatever the setting.
    if (!cut || !this.holds.schedulable(id, cut, this.deps.now())) {
      return undefined
    }
    return resolvePublishedUsageLimitState({
      cut,
      hold: this.holds.verdict(id, cut, this.deps.now()),
      cancel: this.deps.host.store.getRecord(id)?.usageLimitContinueCancel,
      attempt: this.attempts.get(id),
      isEligible: () => this.eligible(id, cut)
    })
  }

  isSessionCachedOrLoaded = (id: string): boolean => this.deps.sessions.has(id) || this.cold.has(id)

  readCleanupUsageLimitWait = (id: string, options?: { signal?: AbortSignal }) =>
    readCleanupUsageLimitWaitForController(
      id,
      options,
      this.deps,
      this.cold,
      this.holds,
      this.attempts,
      this.readState,
      this.eligible
    )

  /** See usageLimitCutDisposition; the cut read as the journal stands now. */
  disposition = async (id: string, turnItemId: string): Promise<UsageLimitCutDisposition> => {
    const cut = await this.cold.read(id, true)
    const record = this.deps.host.store.getRecord(id)
    const attempt = this.attempts.get(id)
    return usageLimitCutDisposition({
      cut,
      turnItemId,
      continuable:
        cut !== null &&
        this.enabled() &&
        this.holds.schedulable(id, cut, this.deps.now()) &&
        record?.location.executionHostId === this.deps.host.store.hostId &&
        isUsageLimitChatOpen(this.deps.host.store, id),
      cancel: record?.usageLimitContinueCancel,
      attempt: cut && attempt?.identity === attemptIdentity(cut) ? attempt : undefined
    })
  }

  protected eligible = (id: string, cut: HostUsageLimitCut): cut is Cut =>
    this.continuable(id, cut) && this.holds.schedulable(id, cut, this.deps.now())

  protected continuable = (id: string, cut: HostUsageLimitCut): boolean =>
    !this.disposed && usageLimitCutContinuable(this.deps.host, id, cut)
}
