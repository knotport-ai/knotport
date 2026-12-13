// Registers local Bots to `POST /v1/cloud/bots/register` on sign-in and on Bot create/edit/delete.
// Strictly publishes public metadata + host binding only (never prompts, memory, or local paths).
import type { Bot } from '../../../shared/bot-types'
import type { BotId } from '../../../shared/conversations/chat-view'
import type {
  BotDirectoryBlock,
  BotDirectoryView
} from '../../../shared/conversations/bot-host-wire'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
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

export {
  buildPublicBotRegisterPayload,
  buildRegisterBotsRequest
} from './bot-directory-register-payload'

const DEBOUNCE_MS = 200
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
  onError?: (error: unknown) => void
}

export class BotDirectorySync {
  private registeredLocalIds: readonly BotId[] = []
  private blockedBy: BotDirectoryBlock | null = null
  private canActivateHost = true
  private readonly knownBotIds = new Set<BotId>()
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private keepaliveTimer: ReturnType<typeof setTimeout> | null = null
  private syncChain: Promise<void> = Promise.resolve()
  private failures = 0
  private accountGeneration = 0
  private skipUnownedBots = false
  private disposed = false

  constructor(private readonly deps: BotDirectorySyncDeps) {}

  snapshot = (): BotDirectoryView => {
    const previewEnrollment = this.deps.preview?.snapshot()
    return {
      registeredLocalIds: previewEnrollment
        ? this.registeredLocalIds.filter((id) => previewEnrollment.admittedIds.includes(id))
        : this.registeredLocalIds,
      off: this.deps.off ?? false,
      blockedBy: this.blockedBy,
      ...(previewEnrollment ? { previewEnrollment } : {})
    }
  }

  /** Call on sign-in or reconnect to immediately register all local Bots. */
  onSignedIn(): Promise<void> {
    this.canActivateHost = true
    this.failures = 0
    return this.syncNow()
  }

  /** Call on sign-out to clear timers and reset local registration state. */
  onSignedOut(): void {
    this.accountGeneration += 1
    this.skipUnownedBots = false
    this.canActivateHost = true
    this.clearTimers()
    this.knownBotIds.clear()
    this.registeredLocalIds = []
    this.deps.preview?.resetInspection()
    this.blockedBy = null
    this.failures = 0
  }

  async prepareSwitch(nextAccountId: string): Promise<void> {
    const account = AccountIdSchema.safeParse(this.deps.getAccountId?.())
    const target = AccountIdSchema.safeParse(nextAccountId)
    const host = this.deps.hostRegistration
    if (
      this.disposed ||
      this.deps.off ||
      this.deps.preview?.hasEntries() === false ||
      !host ||
      !account.success ||
      !target.success
    ) {
      return
    }
    const generation = this.accountGeneration
    const isCurrent = () => !this.disposed && generation === this.accountGeneration
    await this.syncChain
    if (!isCurrent()) {
      return
    }
    await this.deps.withAuth((auth) =>
      host.prepareSwitch(auth, account.data, target.data, isCurrent)
    )
  }

  async deactivate(nextAccountId?: string, withAuth = this.deps.withAuth): Promise<void> {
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
    const target = AccountIdSchema.safeParse(nextAccountId)
    if (!target.success || !host.switchGrantFor(target.data)) {
      await withAuth((auth) => host.deactivate(auth, account.data, Boolean(this.deps.preview)))
    }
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

  /** Serialized immediate registration pass against `/v1/cloud/bots/register`. */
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
      const { request, currentBotIds } = buildRegisterBotsRequest({
        bots: this.deps.listBots(),
        previousBotIds: this.knownBotIds,
        deviceId: this.deps.getDeviceId?.() ?? null,
        replaceHostBindings: true
      })
      if (
        request.bots.length === 0 &&
        (request.removed_bot_ids?.length ?? 0) === 0 &&
        !this.deps.preview
      ) {
        this.scheduleKeepalive()
        return
      }
      const account = AccountIdSchema.safeParse(this.deps.getAccountId?.())
      let ownershipRefused = false
      try {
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
          this.onSignedOut()
          return
        }
        this.failures = 0
        this.knownBotIds.clear()
        for (const id of currentBotIds) {
          this.knownBotIds.add(id)
        }
        this.updateRegistration([...result.value.ids].sort(), result.value.blockedBy)
        this.scheduleKeepalive()
      } catch (error) {
        if (!isCurrent()) {
          return
        }
        if (ownershipRefused) {
          this.updateRegistration(this.registeredLocalIds, 'account')
        } else if (
          error instanceof ChatRequestError &&
          (error.errorCode === 'BOT_REPRESENTATION_CHANGED' ||
            error.errorCode === 'BOT_HOST_ACTIVATION_REQUIRED' ||
            error.errorCode === 'BOT_HOST_MISMATCH')
        ) {
          this.updateRegistration([], error.errorCode === 'BOT_HOST_MISMATCH' ? 'host' : 'sign-in')
        }
        this.failures += 1
        this.deps.onError?.(error)
        this.scheduleKeepalive()
      }
    }
    this.syncChain = this.syncChain.then(run, run)
    return this.syncChain
  }

  dispose(): void {
    this.disposed = true
    this.clearTimers()
    this.knownBotIds.clear()
  }

  private updateRegistration(ids: readonly BotId[], blockedBy: BotDirectoryBlock | null): void {
    if (
      blockedBy !== this.blockedBy ||
      ids.length !== this.registeredLocalIds.length ||
      ids.some((id, index) => id !== this.registeredLocalIds[index])
    ) {
      this.registeredLocalIds = ids
      this.blockedBy = blockedBy
      this.deps.onRegisteredBotsChanged?.()
    }
  }

  private scheduleKeepalive(): void {
    if (this.disposed || !this.deps.isSignedIn()) {
      return
    }
    this.clearKeepalive()
    const baseMs = this.deps.keepaliveMs ?? KEEPALIVE_MS
    const delayMs =
      this.failures === 0
        ? baseMs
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

  private clearTimers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.clearKeepalive()
  }
}
