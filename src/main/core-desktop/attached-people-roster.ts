import type {
  BotDirectoryFailure,
  BotDirectorySyncState
} from '../../shared/conversations/bot-host-wire'
import {
  blockForFailure,
  directoryFailure,
  directoryRetryDelayMs,
  shouldAutoRetryFailure,
  traceDirectorySync
} from '../bots/shared-groups/bot-directory-status'
import { BotIdSchema, type BotId } from '../../shared/conversations/chat-view'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { membershipRequired } from './attached-people-chat'
import type { ConfirmedDesktopWindowAccess } from './desktop-window-authority'

export type EnrolledRoute = { botId: BotId; enrollmentId: string }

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
  let rosterCheckedAt = 0
  let rosterState: BotDirectorySyncState = 'idle'
  let rosterFailure: BotDirectoryFailure | null = null
  let rosterRetryAt: number | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let failures = 0
  let disposed = false

  const botList = () =>
    runtime.bots.enabled()
      ? runtime.bots.list().filter((bot) => !bot.paused && (!bot.hostId || bot.hostId === 'local'))
      : []
  const registeredBots = () => botList().filter((bot) => registered.has(BotIdSchema.parse(bot.id)))
  const renew = async (route: EnrolledRoute) => {
    const access = assertCurrent()
    if (!botList().some((bot) => bot.id === route.botId)) {
      throw membershipRequired()
    }
    await registration.renewWindowRoute(
      access.auth,
      access,
      route,
      () => current()?.auth.accessToken === access.auth.accessToken
    )
    assertCurrent()
  }
  const requireBot = async (botId: BotId) => {
    const route = (await enrolledRoutes()).find((entry) => entry.botId === botId)
    if (!route || !registered.has(botId)) {
      throw membershipRequired()
    }
    await renew(route)
  }
  const isRegistered = (id: BotId) => registered.has(id)
  const clearRetry = () => {
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }
  function publishRoster(
    state: BotDirectorySyncState,
    failure: BotDirectoryFailure | null,
    error?: unknown
  ) {
    clearRetry()
    rosterState = state
    rosterFailure = failure
    let retryInMs: number | null = null
    if (state === 'failed' && !disposed && current() && shouldAutoRetryFailure(failure)) {
      // Same policy as the primary directory: quick retries when transient, slow polls once blocked.
      retryInMs = directoryRetryDelayMs({
        failure,
        blockedBy: blockForFailure(failure),
        failures,
        retryMs
      })
      retryTimer = setTimeout(() => {
        retryTimer = null
        // The retry bypasses the freshness window: the roster is known to be stale.
        rosterCheckedAt = 0
        void refreshRoster().catch(() => undefined)
      }, retryInMs)
      retryTimer.unref?.()
    }
    rosterRetryAt = retryInMs === null ? null : Date.now() + retryInMs
    traceDirectorySync(
      state,
      failure,
      botList().length,
      registeredBots().length,
      Boolean(current()),
      error,
      retryInMs
    )
    notify()
  }

  function refreshRoster(manual = false): Promise<void> {
    if (rosterRefresh) {
      return rosterRefresh
    }
    if (disposed || Date.now() - rosterCheckedAt < (manual ? 1_000 : 5_000)) {
      return Promise.resolve()
    }
    rosterRefresh = (async () => {
      assertCurrent()
      publishRoster('syncing', null)
      let routeError: unknown
      const routes = await enrolledRoutes()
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
      assertCurrent()
      registered = new Set(results.filter((id) => id !== null))
      rosterCheckedAt = Date.now()
      if (results.includes(null)) {
        failures += 1
        publishRoster('failed', directoryFailure(routeError), routeError)
      } else {
        failures = 0
        publishRoster('ready', null)
      }
    })()
      .catch((error) => {
        if (!current()) {
          return
        }
        rosterCheckedAt = Date.now()
        registered.clear()
        failures += 1
        publishRoster('failed', directoryFailure(error), error)
      })
      .then(() => (current() ? onSignedIn() : undefined))
      .finally(() => {
        rosterRefresh = undefined
      })
    return rosterRefresh
  }

  return {
    refreshRoster,
    registeredBots,
    requireBot,
    isRegistered,
    dispose() {
      disposed = true
      clearRetry()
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
