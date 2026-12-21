import type {
  BotDirectoryFailure,
  BotDirectorySyncState
} from '../../shared/conversations/bot-host-wire'
import {
  blockForFailure,
  DIRECTORY_KEEPALIVE_MS,
  directoryFailure,
  directoryRetryDelayMs,
  shouldAutoRetryFailure,
  traceDirectorySync
} from '../bots/shared-groups/bot-directory-status'
import { installBotDirectoryRecovery } from '../bots/shared-groups/bot-directory-recovery'
import { BotIdSchema, type BotId } from '../../shared/conversations/chat-view'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { membershipRequired } from './attached-people-chat'
import type { ConfirmedDesktopWindowAccess } from './desktop-window-authority'

export type EnrolledRoute = { botId: BotId; enrollmentId: string }
const ROUTE_RENEWAL_TIMEOUT_MS = 10_000

export function attachedPeopleRoster({
  runtime,
  current,
  assertCurrent,
  enrolledRoutes,
  registration,
  notify,
  onSignedIn,
  retryMs
}: {
  runtime: KnotportRuntimeService
  current: () => ConfirmedDesktopWindowAccess | null
  assertCurrent: () => ConfirmedDesktopWindowAccess
  enrolledRoutes: () => Promise<readonly EnrolledRoute[]>
  registration: Pick<BotHostRegistration, 'renewWindowRoute'>
  notify: () => void
  onSignedIn: () => void | Promise<void>
  retryMs?: number
}) {
  let registered = new Set<BotId>()
  let rosterRefresh: Promise<void> | undefined
  let rosterCheckedAt = -Infinity
  let rosterState: BotDirectorySyncState = 'idle'
  let rosterFailure: BotDirectoryFailure | null = null
  let rosterRetryAt: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let recoveryPending = false
  const stopped = new AbortController()
  const active = () => !stopped.signal.aborted && Boolean(current())
  const recovery = installBotDirectoryRecovery({ recover })

  const botList = () =>
    runtime.bots.enabled()
      ? runtime.bots.list().filter((bot) => !bot.paused && (!bot.hostId || bot.hostId === 'local'))
      : []
  const registeredBots = () => botList().filter((bot) => registered.has(BotIdSchema.parse(bot.id)))
  const renew = async (route: EnrolledRoute) => {
    stopped.signal.throwIfAborted()
    const access = assertCurrent()
    if (!botList().some((bot) => bot.id === route.botId)) {
      throw membershipRequired()
    }
    const isCurrent = () =>
      !stopped.signal.aborted && current()?.auth.accessToken === access.auth.accessToken
    const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(ROUTE_RENEWAL_TIMEOUT_MS)])
    await registration.renewWindowRoute(access.auth, access, route, isCurrent, signal)
    if (!isCurrent()) {
      throw membershipRequired()
    }
  }
  const requireBot = async (botId: BotId) => {
    stopped.signal.throwIfAborted()
    assertCurrent()
    const route = (await enrolledRoutes()).find((entry) => entry.botId === botId)
    if (!route || !registered.has(botId)) {
      throw membershipRequired()
    }
    await renew(route)
  }
  const isRegistered = (id: BotId) => registered.has(id)
  function publishRoster(
    state: BotDirectorySyncState,
    failure: BotDirectoryFailure | null,
    error?: unknown,
    ids = registered
  ) {
    const previousState = rosterState
    const previousFailure = rosterFailure
    const previousRetryAt = rosterRetryAt
    const idsChanged = ids.size !== registered.size || [...ids].some((id) => !registered.has(id))
    registered = ids
    rosterState = state
    rosterFailure = failure
    let retryInMs: number | null = null
    if (state === 'failed' && shouldAutoRetryFailure(failure)) {
      // Same policy as the primary directory: quick retries when transient, slow polls once blocked.
      retryInMs = directoryRetryDelayMs({
        failure,
        blockedBy: blockForFailure(failure),
        failures,
        retryMs
      })
    }
    const nextDelay = state === 'ready' ? DIRECTORY_KEEPALIVE_MS : retryInMs
    if (nextDelay !== null) {
      timer = setTimeout(() => {
        timer = undefined
        void recover().catch(() => undefined)
      }, nextDelay)
      timer.unref?.()
    }
    rosterRetryAt = retryInMs === null ? null : Date.now() + retryInMs
    traceDirectorySync(
      state,
      failure,
      botList().length,
      registeredBots().length,
      true,
      error,
      retryInMs
    )
    if (
      idsChanged ||
      state !== previousState ||
      failure !== previousFailure ||
      rosterRetryAt !== previousRetryAt
    ) {
      notify()
    }
  }

  function recover(): Promise<void> {
    if (rosterRefresh) {
      recoveryPending = true
      return rosterRefresh
    }
    rosterCheckedAt = -Infinity
    return refreshRoster()
  }

  function refreshRoster(manual = false): Promise<void> {
    if (rosterRefresh) {
      return rosterRefresh
    }
    if (!active() || Date.now() - rosterCheckedAt < (manual ? 1_000 : 5_000)) {
      return Promise.resolve()
    }
    clearTimeout(timer)
    timer = undefined
    rosterRefresh = Promise.resolve()
      .then(async () => {
        if (!active()) {
          return
        }
        if (rosterState !== 'ready') {
          publishRoster('syncing', null)
        }
        let routeError: unknown
        const routes = await enrolledRoutes()
        if (!active()) {
          return
        }
        const ids = new Set(botList().map((bot) => bot.id))
        const results = await Promise.all(
          routes
            .filter((route) => ids.has(route.botId))
            .map(async (route) => {
              try {
                await renew(route)
                return route.botId
              } catch (error) {
                routeError = error
                return null
              }
            })
        )
        if (!active()) {
          return
        }
        const idsRenewed = new Set(results.filter((id) => id !== null))
        rosterCheckedAt = Date.now()
        if (results.includes(null)) {
          failures += 1
          publishRoster('failed', directoryFailure(routeError), routeError, idsRenewed)
        } else {
          failures = 0
          publishRoster('ready', null, undefined, idsRenewed)
        }
      })
      .catch((error) => {
        if (!active()) {
          return
        }
        rosterCheckedAt = Date.now()
        failures += 1
        publishRoster('failed', directoryFailure(error), error, new Set())
      })
      .finally(() => {
        rosterRefresh = undefined
        if (recoveryPending && active()) {
          recoveryPending = false
          void recover().catch(() => undefined)
        }
      })
    return rosterRefresh.then(() => (active() ? onSignedIn() : undefined))
  }

  return {
    refreshRoster,
    observeChat: recovery.observeChat,
    registeredBots,
    requireBot,
    isRegistered,
    dispose() {
      stopped.abort()
      recovery.dispose()
      clearTimeout(timer)
      registered.clear()
      rosterRetryAt = null
    },
    botDirectory: () => ({
      syncState: rosterState,
      failure: rosterFailure,
      retryAt: rosterRetryAt,
      registeredLocalIds: registeredBots().map((bot) => BotIdSchema.parse(bot.id)),
      off: false,
      blockedBy: blockForFailure(rosterFailure)
    })
  }
}
