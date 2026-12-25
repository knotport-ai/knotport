import type { BotId } from '../../../shared/conversations/chat-view'
import type {
  BotDirectoryBlock,
  BotDirectorySyncState,
  BotDirectoryFailure,
  BotDirectoryView
} from '../../../shared/conversations/bot-host-wire'
import {
  DIRECTORY_KEEPALIVE_MS,
  blockFailure,
  blockForFailure,
  directoryFailure,
  directoryRetryDelayMs,
  shouldAutoRetryFailure,
  traceDirectorySync
} from './bot-directory-status'
import { isUnreadableSigningKeyError } from '../../security/owner-command-signer-storage'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { BotDirectoryRegistration } from './bot-directory-register-payload'
import { directoryRequest } from './bot-directory-request'
import { BotPictureShare, type PicturePass } from './bot-picture-share'
import { registerDirectoryPass } from './bot-directory-pass'
import type { BotDirectorySyncDeps } from './bot-directory-sync-deps'

/**
 * The single source of truth for which local bots People can route to. Every reader (direct
 * chats, groups, threads, the attached window) projects this state; none of them retries on its
 * own. A failed pass always carries the time of the next automatic attempt, so a prerequisite that
 * is not ready yet (signing key, bot store, token refresh, network) heals without user action.
 */
export abstract class BotDirectoryRegistrationState {
  private registeredLocalIds: readonly BotId[] = []
  protected renewedIds: readonly BotId[] = []
  protected blockedBy: BotDirectoryBlock | null = null
  protected canActivateHost = true
  protected readonly knownBotIds = new Set<BotId>()
  protected debounceTimer: ReturnType<typeof setTimeout> | null = null
  private keepaliveTimer: ReturnType<typeof setTimeout> | null = null
  protected syncChain: Promise<void> = Promise.resolve()
  protected inFlight: Promise<void> | null = null
  /** A pass that has not started yet. Requests join it: it will read the latest bots anyway. */
  protected queued: Promise<void> | null = null
  protected nextAutomaticRefresh = 0
  protected nextManualRefresh = 0
  protected state: BotDirectorySyncState = 'idle'
  private failure: BotDirectoryFailure | null = null
  private retryAt: number | null = null
  private localCount = 0
  private refused: BotDirectoryRegistration['refused']
  private signingKeyUnreadable = false
  /** The account whose owner asked to move its offline bots here. Outlives a sign-in it may need. */
  protected rebindAccount: string | null = null
  protected syncingAccount: string | null = null
  protected failures = 0
  protected accountGeneration = 0
  protected skipUnownedBots = false
  protected disposed = false
  protected readonly pictureShare = new BotPictureShare()

  constructor(protected readonly deps: BotDirectorySyncDeps) {
    if (deps.off) {
      this.state = 'failed'
      this.failure = 'sync_disabled'
      traceDirectorySync(this.state, this.failure, 0, 0, false)
    }
  }

  snapshot = (): BotDirectoryView => {
    const previewEnrollment = this.deps.preview?.snapshot()
    return {
      syncState: this.state,
      failure: this.failure,
      retryAt: this.retryAt,
      registeredLocalIds: previewEnrollment
        ? this.registeredLocalIds.filter((id) => previewEnrollment.admittedIds.includes(id))
        : this.registeredLocalIds,
      off: this.deps.off ?? false,
      blockedBy: this.blockedBy,
      ...(this.refused?.bots ? { refusedBots: this.refused.bots } : {}),
      ...(this.signingKeyUnreadable && this.canRebind() ? { signingKeyReplaceable: true } : {}),
      ...(previewEnrollment ? { previewEnrollment } : {})
    }
  }

  /** Serialize registration across sign-ins, edits, keepalives and retries. */
  syncNow(): Promise<void> {
    if (this.disposed || this.deps.off) {
      return Promise.resolve()
    }
    if (this.queued) {
      return this.queued
    }
    const generation = this.accountGeneration
    const isCurrent = () => !this.disposed && generation === this.accountGeneration
    let pass: Promise<void> | null = null
    const run = async (): Promise<void> => {
      if (this.queued === pass) {
        this.queued = null
      }
      if (!isCurrent() || !this.deps.isSignedIn()) {
        return
      }
      this.clearKeepalive()
      let ownershipRefused = false
      let pictures: PicturePass | null = null
      try {
        this.syncingAccount = this.deps.getAccountId?.() ?? null
        const pass = await directoryRequest(this.deps, this.pictureShare, this.knownBotIds)
        if (!isCurrent()) {
          return
        }
        const { request, currentBotIds } = pass
        pictures = pass.pictures
        this.localCount = request.bots.length
        if (!request.bots.length && !request.removed_bot_ids?.length && !this.deps.preview) {
          this.failures = 0
          this.updateRegistration([], null, 'ready')
          return
        }
        // Keep healthy suggestions stable during periodic renewals.
        if (
          this.state !== 'ready' ||
          request.bots.some((bot) => !this.knownBotIds.has(bot.bot_id))
        ) {
          this.updateRegistration(this.registeredLocalIds, this.blockedBy, 'syncing')
        }
        const account = AccountIdSchema.safeParse(this.syncingAccount)
        const result = await this.deps.withAuth((auth) =>
          registerDirectoryPass(auth, {
            deps: this.deps,
            account: account.success ? account.data : null,
            request,
            canActivateHost: this.canActivateHost,
            skipUnownedBots: this.skipUnownedBots,
            isCurrent,
            onOwnershipRefused: () => (ownershipRefused = isCurrent()),
            ...(this.rebindAccount !== null && this.rebindAccount === this.syncingAccount
              ? { reclaim: { attempted: () => (this.rebindAccount = null) } }
              : {})
          })
        )
        if (!isCurrent()) {
          return
        }
        if (result.status === 'off') {
          // The session can be temporarily unavailable while the account remains selected.
          this.deps.preview?.resetInspection()
          this.failures += 1
          this.updateRegistration([], 'sign-in', 'failed', 'auth')
          return
        }
        if (ownershipRefused) {
          this.skipUnownedBots = true
        }
        pictures.settle(result.value.pictures)
        this.knownBotIds.clear()
        for (const id of currentBotIds) {
          this.knownBotIds.add(id)
        }
        const { ids, blockedBy, renewed, canActivateHost, refused } = result.value
        this.renewedIds = renewed
        this.canActivateHost = canActivateHost
        // A successful HTTP response can still omit requested cards. Preview has its own admission rules.
        if (
          !this.deps.preview &&
          !blockedBy &&
          request.bots.some((bot) => !ids.includes(bot.bot_id))
        ) {
          this.failures += 1
          this.updateRegistration([...ids].sort(), null, 'failed', 'server_error')
          return
        }
        this.failures = 0
        this.updateRegistration(
          [...ids].sort(),
          blockedBy,
          blockedBy ? 'failed' : 'ready',
          blockFailure(blockedBy),
          undefined,
          refused
        )
      } catch (error) {
        if (!isCurrent()) {
          return
        }
        pictures?.failed(error)
        this.failures += 1
        const failure = directoryFailure(error)
        const refusal = ownershipRefused ? 'account' : blockForFailure(failure)
        this.updateRegistration(
          refusal ? [] : this.registeredLocalIds,
          refusal ?? this.blockedBy,
          'failed',
          failure,
          error
        )
      } finally {
        if (isCurrent()) {
          this.scheduleNext()
        }
      }
    }
    pass = this.syncChain.then(run, run).finally(() => {
      if (this.inFlight === pass) {
        this.inFlight = null
      }
    })
    this.syncChain = pass
    this.inFlight = pass
    this.queued = pass
    return pass
  }

  dispose(): void {
    this.disposed = true
    this.clearTimers()
    this.knownBotIds.clear()
  }

  protected updateRegistration(
    ids: readonly BotId[],
    blockedBy: BotDirectoryBlock | null,
    state: BotDirectorySyncState,
    failure: BotDirectoryFailure | null = null,
    error?: unknown,
    refused?: BotDirectoryRegistration['refused']
  ): void {
    const changed =
      state !== this.state ||
      failure !== this.failure ||
      blockedBy !== this.blockedBy ||
      ids.length !== this.registeredLocalIds.length ||
      ids.some((id, index) => id !== this.registeredLocalIds[index])
    if (!changed && state !== 'failed') {
      return
    }
    this.registeredLocalIds = ids
    this.blockedBy = blockedBy
    this.state = state
    this.failure = failure
    // Keep the reasons on screen while the same bots are checked again.
    this.refused = state === 'syncing' ? this.refused : refused
    this.signingKeyUnreadable = isUnreadableSigningKeyError(error)
    const retryInMs = state === 'failed' && this.willRetry() ? this.nextDelayMs() : null
    this.retryAt = retryInMs === null ? null : Date.now() + retryInMs
    const accountMatch =
      this.syncingAccount !== null &&
      this.syncingAccount === this.deps.getAccountId?.() &&
      blockedBy !== 'account'
    traceDirectorySync(
      state,
      failure,
      this.localCount,
      ids.length,
      accountMatch,
      error,
      retryInMs,
      refused
    )
    // A new retry time is a state change for the picker even when the failure repeats.
    this.deps.onRegisteredBotsChanged?.()
  }

  protected canRebind(): boolean {
    return Boolean(
      !this.disposed &&
      !this.deps.off &&
      !this.deps.preview &&
      this.deps.hostRegistration &&
      this.deps.isSignedIn()
    )
  }

  private willRetry(): boolean {
    return (
      !this.disposed &&
      !this.deps.off &&
      this.deps.isSignedIn() &&
      (this.state !== 'failed' || shouldAutoRetryFailure(this.failure))
    )
  }

  private nextDelayMs(): number {
    if (this.state !== 'failed') {
      return this.pictureShare.nextPassMs() ?? this.deps.keepaliveMs ?? DIRECTORY_KEEPALIVE_MS
    }
    return directoryRetryDelayMs({
      failure: this.failure,
      blockedBy: this.blockedBy,
      failures: this.failures,
      keepaliveMs: this.deps.keepaliveMs,
      retryMs: this.deps.retryMs
    })
  }

  private scheduleNext(): void {
    if (!this.willRetry() || this.queued) {
      return
    }
    this.clearKeepalive()
    this.keepaliveTimer = setTimeout(() => {
      this.keepaliveTimer = null
      void this.syncNow()
    }, this.nextDelayMs())
    this.keepaliveTimer.unref?.()
  }

  private clearKeepalive(): void {
    if (this.keepaliveTimer) {
      clearTimeout(this.keepaliveTimer)
      this.keepaliveTimer = null
    }
  }

  protected clearTimers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.clearKeepalive()
  }
}
