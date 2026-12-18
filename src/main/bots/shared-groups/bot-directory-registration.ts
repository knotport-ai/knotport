import type { Bot } from '../../../shared/bot-types'
import type { BotId } from '../../../shared/conversations/chat-view'
import type {
  BotDirectoryBlock,
  BotDirectorySyncState,
  BotDirectoryFailure,
  BotDirectoryView
} from '../../../shared/conversations/bot-host-wire'
import {
  blockFailure,
  blockForFailure,
  directoryFailure,
  traceDirectorySync
} from './bot-directory-status'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { BotHostRegistration } from './bot-host-registration'
import type { WithSyncAuth } from '../../people/people-service'
import {
  buildRegisterBotsRequest,
  type BotDirectoryRegisterFn,
  type BotDirectoryRegistration
} from './bot-directory-register-payload'
import { registerLegacyDirectory } from './bot-directory-legacy-registration'
import type { createPreviewBotDirectory } from './preview-bot-directory'

const KEEPALIVE_MS = 25_000
const MAX_BACKOFF_MS = 120_000

export type BotDirectorySyncDeps = {
  listBots: () => readonly Bot[]
  withAuth: WithSyncAuth
  registerBots: BotDirectoryRegisterFn
  getDeviceId?: () => string | null
  getAccountId?: () => string | null
  hostRegistration?: BotHostRegistration
  isSignedIn: () => boolean
  /** `KNOTPORT_BOT_DIRECTORY_SYNC=off`: never register, so another host keeps the bots' routing. */
  off?: boolean
  preview?: Pick<
    ReturnType<typeof createPreviewBotDirectory>,
    'hasEntries' | 'hasPendingWork' | 'snapshot' | 'resetInspection' | 'sync'
  >
  debounceMs?: number
  keepaliveMs?: number
  onRegisteredBotsChanged?: () => void
}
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
  protected nextAutomaticRefresh = 0
  protected nextManualRefresh = 0
  protected state: BotDirectorySyncState = 'idle'
  private failure: BotDirectoryFailure | null = null
  private localCount = 0
  protected syncingAccount: string | null = null
  protected failures = 0
  protected accountGeneration = 0
  protected skipUnownedBots = false
  protected disposed = false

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
      registeredLocalIds: previewEnrollment
        ? this.registeredLocalIds.filter((id) => previewEnrollment.admittedIds.includes(id))
        : this.registeredLocalIds,
      off: this.deps.off ?? false,
      blockedBy: this.blockedBy,
      ...(previewEnrollment ? { previewEnrollment } : {})
    }
  }

  /** Serialize registration across sign-ins, edits and keepalives. */
  syncNow(): Promise<void> {
    if (this.disposed || this.deps.off) {
      return Promise.resolve()
    }
    const generation = this.accountGeneration
    const isCurrent = () => !this.disposed && generation === this.accountGeneration
    const run = async (): Promise<void> => {
      if (!isCurrent() || !this.deps.isSignedIn()) {
        return
      }
      this.clearKeepalive()
      let ownershipRefused = false
      let renewed: readonly BotId[] = []
      try {
        this.syncingAccount = this.deps.getAccountId?.() ?? null
        const { request, currentBotIds } = buildRegisterBotsRequest({
          bots: this.deps.listBots(),
          previousBotIds: this.knownBotIds,
          deviceId: this.deps.getDeviceId?.() ?? null,
          replaceHostBindings: true
        })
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
        const result = await this.deps.withAuth<BotDirectoryRegistration>(async (auth) => {
          if (!isCurrent()) {
            return { ids: [], blockedBy: null }
          }
          if (this.deps.preview) {
            if (!account.success) {
              return { ids: [], blockedBy: 'sign-in' }
            }
            const registration = await this.deps.preview.sync(
              auth,
              account.data,
              request,
              this.canActivateHost,
              isCurrent
            )
            if (isCurrent()) {
              renewed = registration.ids
              this.canActivateHost &&= !this.deps.preview.hasPendingWork(request)
            }
            return registration
          }
          if (this.deps.hostRegistration && account.success) {
            const signed = await this.deps.hostRegistration.sync(
              auth,
              account.data,
              request,
              this.canActivateHost,
              isCurrent
            )
            if (signed) {
              if (isCurrent()) {
                renewed = signed.bots
                  .filter((bot) => bot.owner_account_id === account.data && bot.host_online)
                  .map((bot) => bot.bot_id)
                this.canActivateHost = false
              }
              return {
                ids: signed.bots.map((bot) => bot.bot_id),
                blockedBy: signed.refused_bot_ids.length ? ('host' as const) : null
              }
            }
          }
          const legacy = await registerLegacyDirectory(
            this.deps.registerBots,
            auth,
            request,
            this.skipUnownedBots,
            () => (ownershipRefused = isCurrent())
          )
          if (ownershipRefused && isCurrent()) {
            this.skipUnownedBots = true
          }
          return legacy
        })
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
        this.knownBotIds.clear()
        for (const id of currentBotIds) {
          this.knownBotIds.add(id)
        }
        // Legacy registration cannot prove a signed host lease.
        this.renewedIds = renewed
        const { ids, blockedBy } = result.value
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
          blockFailure(blockedBy)
        )
      } catch (error) {
        if (!isCurrent()) {
          return
        }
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
          this.scheduleKeepalive()
        }
      }
    }
    const pass = this.syncChain.then(run, run).finally(() => {
      if (this.inFlight === pass) {
        this.inFlight = null
      }
    })
    this.syncChain = pass
    this.inFlight = pass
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
    error?: unknown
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
    const accountMatch =
      this.syncingAccount !== null &&
      this.syncingAccount === this.deps.getAccountId?.() &&
      blockedBy !== 'account'
    traceDirectorySync(state, failure, this.localCount, ids.length, accountMatch, error)
    if (changed) {
      this.deps.onRegisteredBotsChanged?.()
    }
  }

  private scheduleKeepalive(): void {
    if (this.disposed || !this.deps.isSignedIn()) {
      return
    }
    this.clearKeepalive()
    const baseMs = this.deps.keepaliveMs ?? KEEPALIVE_MS
    // The server lease lasts 40 seconds. Give a transient renewal failure one
    // early retry before falling back to exponential backoff.
    const retryRenewal =
      this.failures === 1 && this.registeredLocalIds.length > 0 && this.failure === 'network'
    const delayMs = retryRenewal
      ? Math.min(3000, baseMs)
      : Math.min(baseMs * 2 ** Math.min(this.failures, 4), MAX_BACKOFF_MS)
    this.keepaliveTimer = setTimeout(() => {
      this.keepaliveTimer = null
      void this.syncNow()
    }, delayMs)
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
