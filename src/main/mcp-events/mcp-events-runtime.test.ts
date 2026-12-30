// Knotport Cloud events as a host has them: the account service and its hooks, the stored session,
// the inbox and its file are the real ones, against one loopback server for sign-in and events.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProfileStoragePaths from '../knotport-profiles/profile-storage-paths'
import { setMainHttpClient } from '../network/http-client'
import type * as EventSession from './mcp-event-session'

const profile = vi.hoisted(() => ({ folder: '' }))
/** Runs as soon as the MCP client is loaded, before anything is done with it. */
const loading = vi.hoisted((): { done: (() => void) | null } => ({ done: null }))
vi.mock('./mcp-event-session', async (importOriginal) => {
  const original = await importOriginal<typeof EventSession>()
  return {
    ...original,
    get McpEventSession() {
      loading.done?.()
      return original.McpEventSession
    }
  }
})
vi.mock('../knotport-profiles/profile-storage-paths', async (importOriginal) => ({
  ...(await importOriginal<typeof ProfileStoragePaths>()),
  getProfileUserDataPath: () => profile.folder
}))

import { KnotportAccountService } from '../knotport-profiles/knotport-account-service'
import {
  resetManagedPolicyStateForTests,
  setManagedPolicyStateForTests
} from '../knotport-profiles/managed-policy/managed-policy-state'
import { CLOUD_NETWORK_EVENTS } from './cloud-events'
import {
  cloudSessionAnswer,
  readRights,
  signInToCloud,
  useAppFolder
} from './cloud-sign-in.test-fixture'
import { eventually, InboxWorld, settle } from './mcp-event-inbox.test-fixture'
import {
  runtimeCloudEvents,
  startRuntimeCloudEvents,
  stopRuntimeMcpEvents
} from './mcp-events-runtime'

const LOGOUT = '/v1/desktop/auth/logout'
const REFRESH = '/v1/desktop/auth/refresh'
/** Longer than the shortest wait between two polls. */
const A_POLL_MS = 1_300
const GRACE_HOURS = 72

describe('a host’s Knotport Cloud events', () => {
  let world: InboxWorld
  let runtime: Parameters<typeof startRuntimeCloudEvents>[0]
  let account: KnotportAccountService
  const changed = vi.fn()
  /** What a host still does as the account before its session is revoked. */
  const cleanUp = vi.fn<() => Promise<void>>()
  let leaveApp: () => void

  beforeAll(() => {
    leaveApp = useAppFolder(() => profile.folder)
  })

  afterAll(() => leaveApp())

  beforeEach(async () => {
    world = await InboxWorld.create()
    profile.folder = world.folder
    vi.stubEnv('KNOTPORT_CLOUD_API_URL', new URL(world.server.url).origin)
    vi.stubEnv('KNOTPORT_CLOUD_CLIENT_ID', 'test-client')
    world.server.eventNames = [...CLOUD_NETWORK_EVENTS]
    world.server.tokens.set('token-b', 'account-b')
    world.server.routes.set(LOGOUT, () => ({ status: 200, body: {} }))
    changed.mockReset()
    cleanUp.mockReset().mockResolvedValue()
    runtime = { mcpEvents: world.store, notifyNetworkAccessChanged: changed }
    // As both hosts wire them.
    account = new KnotportAccountService({
      openBrowser: () => Promise.resolve(),
      userDataPath: () => profile.folder,
      hooks: {
        onAuthMutation: () => runtimeCloudEvents(runtime)?.accountChanged(),
        onBeforeSignOut: () => {
          runtimeCloudEvents(runtime)?.signOutStarted()
          return cleanUp()
        },
        onAfterSignOut: () => runtimeCloudEvents(runtime)?.signOutFinished()
      }
    })
  })

  afterEach(async () => {
    await stopRuntimeMcpEvents(runtime)
    loading.done = null
    resetManagedPolicyStateForTests()
    setMainHttpClient(null)
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await world.dispose()
  })

  const signIn = (userId: string, accessToken?: string, expiresInMs?: number): void =>
    signInToCloud(profile.folder, userId, accessToken, expiresInMs)

  /** An organization this computer requires, and when the account was last seen in one: long enough
   *  ago that it holds for this long. */
  function requireOrganization(holdsForMs: number, activeOrgId?: string): void {
    setManagedPolicyStateForTests({
      status: 'active',
      policy: {
        requireSignIn: true,
        allowedOrgIds: ['org-1'],
        offlineGraceHours: GRACE_HOURS,
        source: 'macos-mdm'
      }
    })
    // ast-grep-ignore: test-no-wall-clock -- the grace runs out while a real server is being polled.
    const refreshedAt = Date.now() - GRACE_HOURS * 3_600_000 + holdsForMs
    readRights(profile.folder, refreshedAt, activeOrgId)
  }

  /** Nothing goes out any more, and no stream is left open. */
  async function expectSilence(): Promise<void> {
    await eventually(() => expect(world.server.openStreams).toBe(0))
    const requests = world.server.requests.length
    await settle(A_POLL_MS)
    expect(world.server.requests).toHaveLength(requests)
  }

  async function following(): Promise<void> {
    startRuntimeCloudEvents(runtime, { whenNetworkReady: Promise.resolve() })
    await eventually(() => expect(runtimeCloudEvents(runtime)?.following).toBe(true))
  }

  it('tells the runtime of a change on the signed-in account', async () => {
    signIn('account-a')
    await following()
    await settle(2_100)
    changed.mockClear()
    world.server.emit('one')
    await eventually(() => expect(changed).toHaveBeenCalled())
  })

  it('sends nothing with the session once its sign-out has begun', async () => {
    signIn('account-a')
    await following()
    await account.signOut()
    const { requests } = world.server
    const revoked = requests.findIndex(({ method }) => method === LOGOUT)
    expect(revoked).toBeGreaterThan(0)
    await settle(A_POLL_MS)
    expect(requests.slice(revoked + 1)).toEqual([])
    expect(runtimeCloudEvents(runtime)?.signedIn).toBeNull()
  })

  it('takes up the account that signs in next, with its own credential alone', async () => {
    signIn('account-a')
    await following()
    await account.signOut()
    const before = world.server.requests.length
    signIn('account-b')
    runtimeCloudEvents(runtime)?.accountChanged()
    await eventually(() => expect(runtimeCloudEvents(runtime)?.following).toBe(true))
    await settle(A_POLL_MS)
    const since = world.server.requests.slice(before)
    expect(new Set(since.map((request) => request.account))).toEqual(new Set(['account-b']))
  })

  it('renews a session the server refuses once, and goes on', async () => {
    signIn('account-a', 'token-old')
    world.server.routes.set(REFRESH, () => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: cloudSessionAnswer('account-a', 'token-a')
    }))
    await following()
    expect(world.server.count(REFRESH)).toBe(1)
  })

  it('ends when the sign-in service no longer knows the session, though nobody signed out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    signIn('account-a')
    await following()
    const signedIn = runtimeCloudEvents(runtime)?.signedIn
    world.server.routes.set(REFRESH, () => ({
      status: 401,
      headers: { 'content-type': 'application/json' },
      body: { error: 'invalid_refresh_token' }
    }))
    world.server.tokens.delete('token-a')
    await eventually(() => expect(signedIn?.aborted).toBe(true))
    expect(runtimeCloudEvents(runtime)?.signedIn).toBeNull()
    const requests = world.server.requests.length
    await settle(A_POLL_MS)
    expect(world.server.requests).toHaveLength(requests)
  })

  it.each(['poll', 'push'] as const)(
    'ends a %s connection when the organization’s offline grace runs out, though nothing else happened',
    async (delivery) => {
      world.server.delivery = [delivery]
      signIn('account-a')
      requireOrganization(60_000)
      await following()
      const signedIn = runtimeCloudEvents(runtime)?.signedIn
      requireOrganization(800)
      await settle(50)
      expect(signedIn?.aborted).toBe(false)
      expect(world.server.openStreams > 0).toBe(delivery === 'push')

      await eventually(() => expect(signedIn?.aborted).toBe(true))
      expect(runtimeCloudEvents(runtime)?.signedIn).toBeNull()
      await expectSilence()

      // The account service answered again.
      requireOrganization(60_000)
      await eventually(() => expect(runtimeCloudEvents(runtime)?.following).toBe(true))
    }
  )

  it('ends when the account leaves the organization this computer requires', async () => {
    world.server.delivery = ['push']
    signIn('account-a')
    requireOrganization(60_000)
    await following()
    const signedIn = runtimeCloudEvents(runtime)?.signedIn
    requireOrganization(60_000, 'org-other')
    await eventually(() => expect(signedIn?.aborted).toBe(true))
    await expectSilence()
  })

  it('goes on once the same account signs in again, after its renewed session was refused too', async () => {
    signIn('account-a')
    await following()
    world.server.routes.set(REFRESH, () => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: cloudSessionAnswer('account-a', 'token-refused')
    }))
    world.server.tokens.delete('token-a')
    await eventually(() => expect(world.server.count(REFRESH)).toBe(1))
    await eventually(() => expect(runtimeCloudEvents(runtime)?.following).toBe(false))
    await expectSilence()
    const refused = runtimeCloudEvents(runtime)?.signedIn
    expect(refused?.aborted).toBe(false)

    world.server.tokens.set('token-next', 'account-a')
    signIn('account-a', 'token-next')
    runtimeCloudEvents(runtime)?.accountChanged()
    await eventually(() => expect(runtimeCloudEvents(runtime)?.following).toBe(true))
    expect(refused?.aborted).toBe(true)
    expect(world.server.count(REFRESH)).toBe(1)
  })

  it('neither renews nor uses a session whose sign-out began while the MCP client loaded', async () => {
    signIn('account-a', 'token-old', -1)
    const opened = vi.spyOn((await import('./mcp-event-session')).McpEventSession, 'open')
    const loaded = new Promise<void>((resolve) => {
      loading.done = () => {
        runtimeCloudEvents(runtime)?.signOutStarted()
        resolve()
      }
    })
    startRuntimeCloudEvents(runtime, { whenNetworkReady: Promise.resolve() })
    await loaded
    await settle(A_POLL_MS)
    expect(world.server.requests).toEqual([])
    expect(opened).not.toHaveBeenCalled()
  })

  it('does not try a failed renewal again while the sign-out is still cleaning up', async () => {
    signIn('account-a', 'token-old', -1)
    const cleaningUp = Promise.withResolvers<void>()
    cleanUp.mockReturnValueOnce(cleaningUp.promise)
    let ended: Promise<unknown[]> | undefined
    world.server.routes.set(REFRESH, () => {
      // Another part of the app waits for the same renewal.
      ended ??= Promise.all([account.refreshAuth(), account.signOut()])
      return { status: 503, body: {} }
    })
    startRuntimeCloudEvents(runtime, { whenNetworkReady: Promise.resolve() })
    await eventually(() => expect(cleanUp).toHaveBeenCalled())
    await settle(A_POLL_MS)
    expect(world.server.count(REFRESH)).toBe(1)
    expect(world.server.count(LOGOUT)).toBe(0)
    cleaningUp.resolve()
    await ended
    expect(world.server.count(LOGOUT)).toBe(1)
    await expectSilence()
    expect(world.server.count(REFRESH)).toBe(1)
  })

  it('reaches the server the way the app reaches the network', async () => {
    const through = vi.fn((url: string, init?: RequestInit) => globalThis.fetch(url, init))
    setMainHttpClient({ fetch: through, proxySession: () => null })
    signIn('account-a')
    await following()
    expect(through.mock.calls.length).toBe(world.server.requests.length)
    for (const [url, init] of through.mock.calls) {
      expect(url).toBe(world.server.url)
      expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' })
      expect(new Headers(init?.headers).has('origin')).toBe(false)
    }
  })

  it('connects to nothing when it is switched off', async () => {
    vi.stubEnv('KNOTPORT_CLOUD_EVENTS_DISABLED', '1')
    signIn('account-a')
    startRuntimeCloudEvents(runtime, { whenNetworkReady: Promise.resolve() })
    await settle(A_POLL_MS)
    expect(world.server.requests).toEqual([])
    expect(runtimeCloudEvents(runtime)?.signedIn?.aborted).toBe(false)
  })

  it('tells of another account even when it is switched off, and of nothing else then', async () => {
    vi.stubEnv('KNOTPORT_CLOUD_EVENTS_DISABLED', '1')
    signIn('account-a')
    startRuntimeCloudEvents(runtime, { whenNetworkReady: Promise.resolve() })
    await eventually(() => expect(runtimeCloudEvents(runtime)?.signedIn).toBeTruthy())
    runtimeCloudEvents(runtime)?.accountChanged()
    await settle()
    expect(changed).not.toHaveBeenCalled()
    signIn('account-b')
    runtimeCloudEvents(runtime)?.accountChanged()
    await eventually(() => expect(changed.mock.calls).toEqual([[true]]))
  })

  it('stops with the inbox, and a sign-in that comes later starts nothing', async () => {
    signIn('account-a')
    await following()
    const signedIn = runtimeCloudEvents(runtime)?.signedIn
    await stopRuntimeMcpEvents(runtime)
    // Whoever waits for a change is let go too.
    expect(signedIn?.aborted).toBe(true)
    const requests = world.server.requests.length
    signIn('account-b')
    runtimeCloudEvents(runtime)?.accountChanged()
    expect(runtimeCloudEvents(runtime)?.signedIn).toBeNull()
    await settle(A_POLL_MS)
    expect(world.server.requests).toHaveLength(requests)
  })
})
