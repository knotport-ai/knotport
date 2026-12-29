// Whose credential the event server is given, over the real profile index and session store.
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetManagedPolicyStateForTests,
  setManagedPolicyStateForTests
} from '../knotport-profiles/managed-policy/managed-policy-state'
import { ensureActiveKnotportProfile } from '../knotport-profiles/profile-index-store'
import { invalidateCloudSessionChanges } from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { refreshCurrentKnotportProfileAuth } from '../knotport-profiles/cloud-auth/profile-cloud-capability-refresh'
import {
  endKnotportCloudSignOut,
  startKnotportCloudSignOut
} from '../knotport-profiles/cloud-auth/profile-cloud-sign-out-progress'
import { setMainHttpClient } from '../network/http-client'
import { cloudEventAccount, cloudEventConnections, cloudSignInHolds } from './cloud-event-account'
import {
  cloudSessionAnswer,
  readRights,
  signInToCloud,
  useAppFolder
} from './cloud-sign-in.test-fixture'
import type { McpEventConnection } from './mcp-event-connection'
import type { McpEventSource } from './mcp-event-types'

const API = 'http://127.0.0.1:9'
const ACCOUNT_A = { apiBaseUrl: API, userId: 'account-a' }
const HOUR = 3_600_000
const EXPIRED = -1

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the resolver goes by its account, not by the source.
const SOURCE = {} as McpEventSource

describe('the Knotport Cloud sign-in events go by', () => {
  let folder = ''
  let leaveApp: () => void
  /** The sign-in service's answers to a renewal, in turn. */
  const renew = vi.fn<() => Promise<Response>>()

  beforeAll(() => {
    leaveApp = useAppFolder(() => folder)
  })

  afterAll(() => leaveApp())

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'cloud-event-account-'))
    vi.stubEnv('KNOTPORT_CLOUD_API_URL', API)
    vi.stubEnv('KNOTPORT_CLOUD_CLIENT_ID', 'test-client')
    renew.mockReset().mockRejectedValue(new TypeError('fetch failed'))
    setMainHttpClient({ fetch: renew, proxySession: () => null })
  })

  afterEach(async () => {
    setMainHttpClient(null)
    resetManagedPolicyStateForTests()
    endKnotportCloudSignOut()
    vi.unstubAllEnvs()
    await rm(folder, { recursive: true, force: true })
  })

  /** How the event server is reached for whoever is signed in now. */
  async function connections() {
    const account = await cloudEventAccount(folder)
    const resolve = cloudEventConnections(folder, account!)
    return (reason: 'open' | 'refresh' = 'open', signal = new AbortController().signal) =>
      resolve(SOURCE, reason, signal)
  }

  const answer = (userId: string, accessToken: string): Response =>
    Response.json(cloudSessionAnswer(userId, accessToken))

  /** An organization that requires a sign-in, to be confirmed every three days. */
  const requireOrganization = (allowedOrgIds = ['org-1']): void =>
    setManagedPolicyStateForTests({
      status: 'active',
      policy: { requireSignIn: true, allowedOrgIds, offlineGraceHours: 72, source: 'macos-mdm' }
    })

  it('is nobody until someone signs in, and reading that leaves no files', async () => {
    await expect(cloudEventAccount(folder)).resolves.toBeNull()
    expect(await readdir(folder)).toEqual([])
    signInToCloud(folder, 'account-a')
    await expect(cloudEventAccount(folder)).resolves.toMatchObject(ACCOUNT_A)
  })

  it('is nobody with the development sign-in, which no server knows', async () => {
    signInToCloud(folder, 'account-a')
    vi.stubEnv('KNOTPORT_CLOUD_DEV_AUTH', '1')
    await expect(cloudEventAccount(folder)).resolves.toBeNull()
  })

  it('is nobody while the organization’s policy blocks this host', async () => {
    signInToCloud(folder, 'account-a')
    readRights(folder, Date.now())
    const account = await cloudEventAccount(folder)
    const connect = await connections()
    const connection = await connect()
    requireOrganization()
    await expect(cloudEventAccount(folder)).resolves.toEqual(account)
    expect(cloudSignInHolds(folder, account!)).toBe(true)
    requireOrganization(['org-other'])
    await expect(cloudEventAccount(folder)).resolves.toBeNull()
    expect(cloudSignInHolds(folder, account!)).toBe(false)
    await expect(connect()).resolves.toBeNull()
    await expectRefused(connection)
  })

  it('sends nothing more once the organization’s offline grace is over, though nobody was told', async () => {
    signInToCloud(folder, 'account-a')
    const now = Date.now()
    readRights(folder, now - 72 * HOUR + 60_000)
    requireOrganization()
    const connection = await (await connections())()
    renew.mockResolvedValue(Response.json({}))
    await connection!.fetch!(connection!.url)
    expect(renew).toHaveBeenCalledTimes(1)
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_001)
    await expectRefused(connection)
    await expect(cloudEventAccount(folder)).resolves.toBeNull()
  })

  /** Nothing goes out through a connection that was given out earlier. */
  async function expectRefused(connection: McpEventConnection | null): Promise<void> {
    renew.mockClear()
    await expect(connection!.fetch!(connection!.url)).rejects.toMatchObject({
      failure: { kind: 'closed' }
    })
    expect(renew).not.toHaveBeenCalled()
  }

  it('counts each sign-in, also of the same account, and not a renewed token', async () => {
    signInToCloud(folder, 'account-a')
    const first = await cloudEventAccount(folder)
    const connect = await connections()
    const connection = await connect()
    renew.mockResolvedValueOnce(answer('account-a', 'token-next'))
    await connect('refresh')
    expect(renew).toHaveBeenCalledTimes(1)
    await expect(cloudEventAccount(folder)).resolves.toEqual(first)
    expect(cloudSignInHolds(folder, first!)).toBe(true)

    signInToCloud(folder, 'account-a', 'token-later')
    const second = await cloudEventAccount(folder)
    expect(second).toMatchObject(ACCOUNT_A)
    expect(second!.signIn).not.toBe(first!.signIn)
    expect(cloudSignInHolds(folder, first!)).toBe(false)
    await expect(connect()).resolves.toBeNull()
    await expectRefused(connection)
  })

  it('reaches the account’s own server, the way the app reaches the network', async () => {
    signInToCloud(folder, 'account-a')
    const connection = await (await connections())()
    expect(connection).toMatchObject({
      url: `${API}/mcp`,
      headers: { authorization: 'Bearer token-a' },
      principalKey: 'account-a'
    })
    renew.mockResolvedValueOnce(Response.json({}))
    await connection!.fetch!(connection!.url, { method: 'POST' })
    expect(renew).toHaveBeenCalledWith(
      `${API}/mcp`,
      expect.objectContaining({ method: 'POST', credentials: 'omit' })
    )
  })

  it('never hands one account’s events the credential of another', async () => {
    signInToCloud(folder, 'account-a')
    const connect = await connections()
    await connect()
    signInToCloud(folder, 'account-b')
    await expect(connect()).resolves.toBeNull()
    await expect(connect('refresh')).resolves.toBeNull()
    // Nor is the other account's session renewed for them.
    signInToCloud(folder, 'account-b', 'token-b', EXPIRED)
    await expect(connect()).resolves.toBeNull()
    expect(renew).not.toHaveBeenCalled()
  })

  it('has nothing to give when the account changed while its session was renewed', async () => {
    signInToCloud(folder, 'account-a', 'token-a', EXPIRED)
    const renewal = Promise.withResolvers<Response>()
    renew.mockReturnValueOnce(renewal.promise)
    const given = (await connections())()
    await vi.waitFor(() => expect(renew).toHaveBeenCalledTimes(1))
    signInToCloud(folder, 'account-b')
    renewal.resolve(answer('account-a', 'token-next'))
    await expect(given).resolves.toBeNull()
  })

  it('renews a refused session once, and does not offer the refused one again', async () => {
    signInToCloud(folder, 'account-a', 'token-old')
    const connect = await connections()
    await connect()
    renew.mockResolvedValueOnce(answer('account-a', 'token-next'))
    await expect(connect('refresh')).resolves.toMatchObject({
      headers: { authorization: 'Bearer token-next' }
    })
    // The server refuses the new one too: that is no sign-out, only something to try later.
    await expect(connect('refresh')).rejects.toThrow('could not be read just now')
    expect(renew).toHaveBeenCalledTimes(1)
  })

  it('leaves a session it could not renew for later', async () => {
    signInToCloud(folder, 'account-a', 'token-a', EXPIRED)
    await expect((await connections())()).rejects.toThrow('fetch failed')
    await expect(cloudEventAccount(folder)).resolves.toMatchObject(ACCOUNT_A)
  })

  it.each([
    ['the connection was let go', (letGo: AbortController) => letGo.abort()],
    [
      'its sign-out began',
      () => invalidateCloudSessionChanges(ensureActiveKnotportProfile(folder).profile.id, folder)
    ]
  ])('does not renew a session once %s, however late that comes', async (_name, end) => {
    for (const reason of ['open', 'refresh'] as const) {
      signInToCloud(folder, 'account-a')
      const connect = await connections()
      await connect()
      signInToCloud(folder, 'account-a', 'token-old', EXPIRED)
      const again = await connections()
      const letGo = new AbortController()
      const given = again(reason, letGo.signal)
      // Between its first look and the request, while the profile is read.
      end(letGo)
      await expect(given).resolves.toBeNull()
      await expect(again(reason, letGo.signal)).resolves.toBeNull()
    }
    expect(renew).not.toHaveBeenCalled()
  })

  it.each([
    ['the connection was let go', (letGo: AbortController) => letGo.abort()],
    ['its sign-out began', () => startKnotportCloudSignOut()],
    ['the organization’s policy blocks this host', () => requireOrganization(['org-other'])]
  ])('does not try a failed renewal again once %s', async (_name, end) => {
    for (const reason of ['open', 'refresh'] as const) {
      renew.mockReset()
      resetManagedPolicyStateForTests()
      endKnotportCloudSignOut()
      // One is renewed as it has run out, the other as the server refused it.
      signInToCloud(folder, 'account-a', 'token-old', reason === 'open' ? EXPIRED : HOUR)
      readRights(folder, Date.now())
      const connect = await connections()
      if (reason === 'refresh') {
        await connect()
      }
      const renewal = Promise.withResolvers<Response>()
      renew.mockReturnValueOnce(renewal.promise)
      const letGo = new AbortController()
      const given = connect(reason, letGo.signal).catch(() => null)
      await vi.waitFor(() => expect(renew).toHaveBeenCalledTimes(1))
      end(letGo)
      renewal.resolve(new Response('', { status: 503 }))
      await expect(given).resolves.toBeNull()
      expect(renew).toHaveBeenCalledTimes(1)
    }
  })

  it('leaves the renewal that lifts the policy its second try', async () => {
    signInToCloud(folder, 'account-a', 'token-old', EXPIRED)
    readRights(folder, Date.now())
    const connect = await connections()
    const renewal = Promise.withResolvers<Response>()
    renew.mockReturnValueOnce(renewal.promise)
    const given = connect()
    await vi.waitFor(() => expect(renew).toHaveBeenCalledTimes(1))
    requireOrganization(['org-other'])
    const lifting = refreshCurrentKnotportProfileAuth(folder)
    renewal.resolve(new Response('', { status: 503 }))
    renew.mockResolvedValueOnce(answer('account-a', 'token-next'))
    renew.mockResolvedValue(Response.json({ capabilities: { flags: {}, refreshedAt: Date.now() } }))
    await expect(given).resolves.toBeNull()
    await expect(lifting).resolves.toMatchObject({ status: 'refreshed' })
    expect(renew).toHaveBeenCalledTimes(3)
  })
})
