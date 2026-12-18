import { afterEach, expect, it, vi } from 'vitest'
import { BotIdSchema } from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { ChatRequestError } from '../people/chat/chat-sync-client'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { attachedPeopleRoster } from './attached-people-roster'
import type { ConfirmedDesktopWindowAccess } from './desktop-window-authority'

const botId = BotIdSchema.parse('attached-bot')
const access: ConfirmedDesktopWindowAccess = {
  binding: {},
  accountId: AccountIdSchema.parse('acct_attached'),
  deviceId: 'device-1',
  appSignInId: 'sign-in-1',
  auth: { baseUrl: 'https://example.test', accessToken: 'synthetic-session' },
  accessTokenExpiresAt: Number.MAX_SAFE_INTEGER,
  hostKeyId: 'host-key',
  epoch: '1'
}

function setup(retryMs = 100) {
  let open = true
  const renewWindowRoute = vi.fn<BotHostRegistration['renewWindowRoute']>(async () => {})
  const notify = vi.fn()
  const bots = {
    enabled: () => true,
    list: () => [{ id: botId, paused: false, hostId: 'local' }]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the roster reads only `bots.enabled` and `bots.list` from the runtime.
  const runtime = { bots } as unknown as KnotportRuntimeService
  const roster = attachedPeopleRoster({
    runtime,
    current: () => (open ? access : null),
    assertCurrent: () => {
      if (!open) {
        throw new Error('The attached People window authorization is unavailable.')
      }
      return access
    },
    enrolledRoutes: async () => [{ botId, enrollmentId: 'enrollment-1' }],
    registration: { renewWindowRoute },
    notify,
    onSignedIn: () => {},
    retryMs
  })
  return {
    roster,
    renewWindowRoute,
    notify,
    close: () => {
      open = false
    }
  }
}

afterEach(() => {
  vi.useRealTimers()
})

it('retries a transient route renewal on its own and exposes the retry time', async () => {
  vi.useFakeTimers()
  const { roster, renewWindowRoute, notify } = setup()
  renewWindowRoute.mockRejectedValueOnce(new TypeError('fetch failed'))
  await roster.refreshRoster()
  expect(roster.botDirectory()).toMatchObject({
    syncState: 'failed',
    failure: 'network',
    blockedBy: null,
    registeredLocalIds: [],
    retryAt: Date.now() + 100
  })
  await vi.advanceTimersByTimeAsync(100)
  expect(roster.botDirectory()).toMatchObject({
    syncState: 'ready',
    failure: null,
    registeredLocalIds: [botId],
    retryAt: null
  })
  expect(renewWindowRoute).toHaveBeenCalledTimes(2)
  // syncing, failed, syncing, ready: every transition reaches the window.
  expect(notify).toHaveBeenCalledTimes(4)
})

it('polls an authorization failure slowly instead of hammering the server', async () => {
  vi.useFakeTimers()
  const { roster, renewWindowRoute } = setup()
  renewWindowRoute.mockRejectedValueOnce(
    new ChatRequestError(401, 'UNAUTHORIZED', null, false, null)
  )
  await roster.refreshRoster()
  expect(roster.botDirectory()).toMatchObject({
    syncState: 'failed',
    failure: 'auth',
    blockedBy: 'sign-in',
    retryAt: Date.now() + 25_000
  })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(renewWindowRoute).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(roster.botDirectory()).toMatchObject({ syncState: 'ready', retryAt: null })
})

it('stops retrying once the window is disposed', async () => {
  vi.useFakeTimers()
  const { roster, renewWindowRoute, close } = setup()
  renewWindowRoute.mockRejectedValue(new TypeError('fetch failed'))
  await roster.refreshRoster()
  expect(roster.botDirectory().retryAt).not.toBeNull()
  roster.dispose()
  close()
  await vi.advanceTimersByTimeAsync(600_000)
  expect(renewWindowRoute).toHaveBeenCalledTimes(1)
  expect(await roster.refreshRoster(true)).toBeUndefined()
  expect(renewWindowRoute).toHaveBeenCalledTimes(1)
})
