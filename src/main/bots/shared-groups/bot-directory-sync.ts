import type { BotId } from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { BotDirectoryRegistrationState } from './bot-directory-registration'
export { type BotDirectorySyncDeps } from './bot-directory-sync-deps'

export {
  buildPublicBotRegisterPayload,
  buildRegisterBotsRequest
} from './bot-directory-register-payload'

const DEBOUNCE_MS = 200

export class BotDirectorySync extends BotDirectoryRegistrationState {
  /** Call on sign-in to immediately register all local Bots, activating this host if needed. */
  onSignedIn(): Promise<void> {
    this.canActivateHost = true
    this.failures = 0
    if (this.rebindAccount !== this.deps.getAccountId?.()) {
      this.rebindAccount = null
    }
    return this.syncNow()
  }

  /**
   * Call when the environment that produced the last failure changed: the chat server became
   * reachable again, the machine woke up, or the cloud session was refreshed. The backoff restarts
   * and a pass runs now, joining any pass already in flight. Host activation stays as it was: only
   * a sign-in may move bots away from another computer.
   */
  recover(): Promise<void> {
    if (this.disposed || this.deps.off || !this.deps.isSignedIn()) {
      return Promise.resolve()
    }
    this.failures = 0
    return this.refresh(true)
  }

  /**
   * The owner asked to move bots here from a computer that is offline. A new key is made only when
   * the owner also confirmed it and the saved one cannot be read; the cloud may then need a sign-in,
   * and the move finishes on the first pass after it.
   */
  async rebind(replaceUnreadableKey: boolean): Promise<boolean> {
    const account = this.deps.getAccountId?.() ?? null
    if (!account || !this.canRebind()) {
      return false
    }
    if (replaceUnreadableKey) {
      try {
        await this.deps.replaceUnreadableKey?.()
      } catch (error) {
        console.warn('[bot-directory-sync] could not replace the signing key:', error)
        return false
      }
      if (account !== this.deps.getAccountId?.()) {
        return false
      }
    }
    this.rebindAccount = account
    this.failures = 0
    await this.syncNow()
    const { syncState, failure, refusedBots } = this.snapshot()
    if (failure === 'activation_required') {
      return true
    }
    this.rebindAccount = null
    return (
      syncState === 'ready' ||
      Boolean(
        failure === 'host_mismatch' &&
        refusedBots?.every((bot) => bot.reason !== 'other_host_offline')
      )
    )
  }

  /** Call on sign-out to clear timers and reset local registration state. */
  onSignedOut(): void {
    this.accountGeneration += 1
    this.renewedIds = []
    this.skipUnownedBots = false
    this.canActivateHost = true
    this.clearTimers()
    this.knownBotIds.clear()
    this.pictureShare.reset()
    this.inFlight = null
    this.queued = null
    this.syncingAccount = null
    this.nextAutomaticRefresh = 0
    this.nextManualRefresh = 0
    this.deps.preview?.resetInspection()
    if (!this.deps.off) {
      this.updateRegistration([], null, 'idle')
    }
    this.failures = 0
  }

  async deactivate(withAuth = this.deps.withAuth): Promise<void> {
    const account = AccountIdSchema.safeParse(this.deps.getAccountId?.())
    if (
      this.disposed ||
      this.deps.off ||
      this.deps.preview?.hasEntries() === false ||
      !this.deps.hostRegistration ||
      !account.success
    ) {
      return
    }
    const host = this.deps.hostRegistration
    await withAuth((auth) => host.deactivate(auth, account.data, Boolean(this.deps.preview)))
  }

  /** Call when any Bot is created, edited, or deleted locally. */
  scheduleSync(): void {
    if (this.disposed || this.deps.off || !this.deps.isSignedIn()) {
      return
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    const delay = this.deps.debounceMs ?? DEBOUNCE_MS
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.syncNow()
    }, delay)
    this.debounceTimer.unref?.()
  }

  /** Capture the host before posting. A picker refresh may be throttled or use cached IDs. */
  prepareBotHostRecovery(
    ids: readonly BotId[],
    hostKey: () => string
  ): (() => Promise<boolean>) | undefined {
    const account = this.deps.getAccountId?.()
    const generation = this.accountGeneration
    const ownsAll = () => {
      const registered = this.snapshot().registeredLocalIds
      const bots = this.deps.listBots()
      return ids.every(
        (id) =>
          registered.includes(id) &&
          bots.some(
            (bot) => bot.id === id && !bot.paused && (!bot.hostId || bot.hostId === 'local')
          )
      )
    }
    if (
      !account ||
      this.syncingAccount !== account ||
      !ids.length ||
      this.blockedBy ||
      !ownsAll()
    ) {
      return undefined
    }
    let originalHost: string
    try {
      originalHost = hostKey()
    } catch {
      // Recovery is optional. A key lookup failure must not keep the outbox retrying.
      return undefined
    }
    const current = () =>
      !this.disposed &&
      generation === this.accountGeneration &&
      this.deps.isSignedIn() &&
      account === this.deps.getAccountId?.() &&
      originalHost === hostKey() &&
      ownsAll()
    return async () => {
      if (!current()) {
        return false
      }
      await this.syncNow()
      return current() && this.state === 'ready' && ids.every((id) => this.renewedIds.includes(id))
    }
  }

  /** Picker requests join existing work. Writes still queue a fresh pass after it. */
  refresh(manual: boolean): Promise<void> {
    if (this.inFlight) {
      return this.inFlight
    }
    const now = Date.now()
    if (
      this.disposed ||
      this.deps.off ||
      !this.deps.isSignedIn() ||
      now < (manual ? this.nextManualRefresh : this.nextAutomaticRefresh)
    ) {
      return Promise.resolve()
    }
    this.nextAutomaticRefresh = now + 15_000
    if (manual) {
      this.nextManualRefresh = now + 1_000
    }
    return this.syncNow()
  }
}
