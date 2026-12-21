import { afterEach, expect, it, vi } from 'vitest'
import { BotIdSchema, type ChatSnapshot } from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { ChatRequestError } from '../people/chat/chat-sync-client'
import { publishSystemResume, publishSystemSuspend } from '../power/system-power-lifecycle'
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

const cleanups = new Set<() => void>()

function setup({
  retryMs = 100,
  signIn = access
}: {
  retryMs?: number
  signIn?: ConfirmedDesktopWindowAccess
} = {}) {
  let open = true
  const renewWindowRoute = vi.fn<BotHostRegistration['renewWindowRoute']>(async () => {})
  const notify = vi.fn()
  const onSignedIn = vi.fn()
  const bots = {
    enabled: () => true,
    list: () => [{ id: botId, paused: false, hostId: 'local' }]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the roster reads only `bots.enabled` and `bots.list` from the runtime.
  const runtime = { bots } as unknown as KnotportRuntimeService
  const roster = attachedPeopleRoster({
    runtime,
    current: () => (open ? signIn : null),
    assertCurrent: () => {
      if (!open) {
        throw new Error('The attached People window authorization is unavailable.')
      }
      return signIn
    },
    enrolledRoutes: async () => [{ botId, enrollmentId: 'enrollment-1' }],
    registration: { renewWindowRoute },
    notify,
    onSignedIn,
    retryMs
  })
  const close = () => {
    open = false
    roster.dispose()
  }
  cleanups.add(close)
  return {
    roster,
    renewWindowRoute,
    notify,
    onSignedIn,
    close
  }
}

afterEach(() => {
  for (const close of cleanups) {
    close()
  }
  cleanups.clear()
  vi.useRealTimers()
})

function chatSnapshot(reachable: boolean, realtimeConnected: boolean): ChatSnapshot {
  return {
    status: 'ready',
    accountId: access.accountId,
    reachable,
    realtimeConnected,
    conversationsByPeer: {},
    revision: 1
  }
}

it('keeps a 40-second route open for external DM and group mentions during desktop idle', async () => {
  vi.useFakeTimers()
  const { roster, renewWindowRoute, notify } = setup()
  let leaseExpiresAt = 0
  renewWindowRoute.mockImplementation(async () => {
    leaseExpiresAt = Date.now() + 40_000
  })
  const phoneFetch: typeof fetch = async (input, init) => {
    expect(init?.method).toBe('POST')
    expect(String(input)).toMatch(/\/v2\/chat\/conversations\/(dm|group)\/messages$/)
    expect(JSON.parse(String(init?.body))).toMatchObject({
      mentions: [{ kind: 'bot', bot_id: botId }]
    })
    return Date.now() < leaseExpiresAt
      ? Response.json({ accepted: true }, { status: 201 })
      : Response.json({ code: 'BOT_HOST_UNAVAILABLE' }, { status: 403 })
  }
  const sendFromPhone = (kind: 'dm' | 'group') =>
    phoneFetch(`https://example.test/v2/chat/conversations/${kind}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: '@Bot hi', mentions: [{ kind: 'bot', bot_id: botId }] })
    })

  expect((await sendFromPhone('dm')).status).toBe(403)
  await roster.refreshRoster()
  for (const kind of ['dm', 'group', 'dm'] as const) {
    await vi.advanceTimersByTimeAsync(41_000)
    expect((await sendFromPhone(kind)).status).toBe(201)
  }
  expect(renewWindowRoute).toHaveBeenCalledTimes(5)
  expect(notify).toHaveBeenCalledTimes(2)
})

it('recovers on realtime reconnect before backoff, then refreshes immediately on system wake', async () => {
  vi.useFakeTimers()
  const { roster, renewWindowRoute } = setup({ retryMs: 60_000 })
  await roster.refreshRoster()
  roster.observeChat(chatSnapshot(true, true))
  roster.observeChat(chatSnapshot(true, false))
  renewWindowRoute.mockRejectedValueOnce(new TypeError('fetch failed'))
  await vi.advanceTimersByTimeAsync(42_000)
  expect(roster.botDirectory().failure).toBe('network')
  expect(renewWindowRoute).toHaveBeenCalledTimes(2)
  roster.observeChat(chatSnapshot(true, true))
  await vi.advanceTimersByTimeAsync(0)
  expect(renewWindowRoute).toHaveBeenCalledTimes(3)
  expect(roster.botDirectory().syncState).toBe('ready')

  publishSystemSuspend()
  vi.setSystemTime(Date.now() + 45_000)
  renewWindowRoute.mockRejectedValueOnce(new TypeError('fetch failed'))
  publishSystemResume()
  await vi.advanceTimersByTimeAsync(0)
  expect(roster.botDirectory().failure).toBe('network')
  expect(renewWindowRoute).toHaveBeenCalledTimes(4)
  // Stale pre-sleep realtime socket drops, then reconnects once Wi-Fi re-associates before the 60s retry timer.
  roster.observeChat(chatSnapshot(true, false))
  roster.observeChat(chatSnapshot(true, true))
  await vi.advanceTimersByTimeAsync(0)
  expect(renewWindowRoute).toHaveBeenCalledTimes(5)
  expect(roster.botDirectory().syncState).toBe('ready')
  expect(roster.botDirectory().registeredLocalIds).toEqual([botId])
  await vi.advanceTimersByTimeAsync(25_000)
  expect(renewWindowRoute).toHaveBeenCalledTimes(6)
})

it('cancels a healthy timer on sign-out', async () => {
  vi.useFakeTimers()
  const { roster, renewWindowRoute, close } = setup()
  await roster.refreshRoster()
  close()
  expect(vi.getTimerCount()).toBe(0)
  publishSystemResume()
  roster.observeChat(chatSnapshot(false, false))
  roster.observeChat(chatSnapshot(true, true))
  await vi.advanceTimersByTimeAsync(100_000)
  expect(renewWindowRoute).toHaveBeenCalledOnce()
})

it('ignores an in-flight lease reply after withdrawal and renews only the fresh same-account sign-in', async () => {
  vi.useFakeTimers()
  const previous = setup()
  await previous.roster.refreshRoster()
  const result = Promise.withResolvers<void>()
  previous.renewWindowRoute.mockReturnValueOnce(result.promise)
  await vi.advanceTimersByTimeAsync(25_000)
  const [, , , isCurrent, signal] = previous.renewWindowRoute.mock.calls[1]!
  expect(isCurrent()).toBe(true)
  previous.close()
  expect(isCurrent()).toBe(false)
  expect(signal?.aborted).toBe(true)
  const newSignIn = {
    ...access,
    binding: {},
    auth: { ...access.auth, accessToken: 'new-synthetic-session' },
    appSignInId: 'sign-in-2',
    epoch: '2'
  }
  const restarted = setup({ signIn: newSignIn })
  await restarted.roster.refreshRoster()
  result.resolve()
  await vi.advanceTimersByTimeAsync(75_000)
  expect(previous.renewWindowRoute).toHaveBeenCalledTimes(2)
  expect(previous.roster.botDirectory().registeredLocalIds).toEqual([])
  expect(previous.onSignedIn).toHaveBeenCalledOnce()
  expect(restarted.renewWindowRoute).toHaveBeenCalledTimes(4)
  for (const [auth, expected] of restarted.renewWindowRoute.mock.calls) {
    expect(auth).toEqual(newSignIn.auth)
    expect(expected).toMatchObject({
      accountId: access.accountId,
      appSignInId: 'sign-in-2',
      epoch: '2'
    })
  }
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
