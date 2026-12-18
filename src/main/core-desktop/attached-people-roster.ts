import type {
  BotDirectoryFailure,
  BotDirectorySyncState
} from '../../shared/conversations/bot-host-wire'
import {
  blockForFailure,
  directoryFailure,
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
  onSignedIn
}: {
  runtime: KnotportRuntimeService
  current: () => ConfirmedDesktopWindowAccess | null
  assertCurrent: () => ConfirmedDesktopWindowAccess
  enrolledRoutes: () => Promise<readonly EnrolledRoute[]>
  registration: Pick<BotHostRegistration, 'renewWindowRoute'>
  notify: () => void
  onSignedIn: () => void | Promise<void>
}) {
  let registered = new Set<BotId>()
  let rosterRefresh: Promise<void> | undefined
  let rosterCheckedAt = 0
  let rosterState: BotDirectorySyncState = 'idle'
  let rosterFailure: BotDirectoryFailure | null = null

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
  function publishRoster(
    state: BotDirectorySyncState,
    failure: BotDirectoryFailure | null,
    error?: unknown
  ) {
    rosterState = state
    rosterFailure = failure
    traceDirectorySync(
      state,
      failure,
      botList().length,
      registeredBots().length,
      Boolean(current()),
      error
    )
    notify()
  }

  function refreshRoster(manual = false): Promise<void> {
    if (rosterRefresh) {
      return rosterRefresh
    }
    if (Date.now() - rosterCheckedAt < (manual ? 1_000 : 5_000)) {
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
        publishRoster('failed', directoryFailure(routeError), routeError)
      } else {
        publishRoster('ready', null)
      }
    })()
      .catch((error) => {
        if (!current()) {
          return
        }
        rosterCheckedAt = Date.now()
        registered.clear()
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
    botDirectory: () => ({
      syncState: rosterState,
      failure: rosterFailure,
      registeredLocalIds: registeredBots().map((bot) => BotIdSchema.parse(bot.id)),
      off: false,
      blockedBy: blockForFailure(rosterFailure)
    })
  }
}
