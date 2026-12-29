// Whether the one refresh everybody shares is tried again, over the real profile index and session store.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cloudSessionAnswer,
  signInToCloud,
  useAppFolder
} from '../../mcp-events/cloud-sign-in.test-fixture'
import { setMainHttpClient } from '../../network/http-client'
import {
  getKnotportCloudAuthConfig,
  type KnotportCloudAuthConfig
} from '../cloud-auth/profile-cloud-auth-config'
import { refreshCurrentKnotportProfileAuth } from '../cloud-auth/profile-cloud-capability-refresh'
import {
  endKnotportCloudSignOut,
  startKnotportCloudSignOut
} from '../cloud-auth/profile-cloud-sign-out-progress'
import {
  resetManagedPolicyStateForTests,
  setManagedPolicyStateForTests
} from '../managed-policy/managed-policy-state'
import { KnotportAccountService } from '../knotport-account-service'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import { AMBIGUOUS_REFRESH_REPLAY_DELAY_MS } from './profile-cloud-refresh-replay-guard'
import { readCloudSession } from './profile-cloud-session-owner'
import { readFreshKnotportCloudSession } from './profile-cloud-session-refresh'
import type { CloudSessionNeed } from './profile-cloud-session-rotation'

const EXPIRED = -1

describe('trying the shared refresh again', () => {
  let folder = ''
  let config: KnotportCloudAuthConfig
  let leaveApp: () => void
  /** The sign-in service's answers, in turn. */
  const refresh = vi.fn<() => Promise<Response>>()

  beforeAll(() => {
    leaveApp = useAppFolder(() => folder)
  })

  afterAll(() => leaveApp())

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'cloud-session-rotation-'))
    vi.stubEnv('KNOTPORT_CLOUD_API_URL', 'http://127.0.0.1:9')
    vi.stubEnv('KNOTPORT_CLOUD_CLIENT_ID', 'test-client')
    const configured = getKnotportCloudAuthConfig()
    if (!configured.configured) {
      throw new Error('Knotport Cloud is not configured.')
    }
    config = configured.config
    refresh.mockReset().mockImplementation(() => Promise.resolve(answer('token-next')))
    setMainHttpClient({ fetch: refresh, proxySession: () => null })
    signInToCloud(folder, 'account-a', 'token-old', EXPIRED)
  })

  afterEach(async () => {
    vi.useRealTimers()
    endKnotportCloudSignOut()
    resetManagedPolicyStateForTests()
    setMainHttpClient(null)
    vi.unstubAllEnvs()
    await rm(folder, { recursive: true, force: true })
  })

  const answer = (accessToken: string): Response =>
    Response.json(cloudSessionAnswer('account-a', accessToken))
  const unavailable = (): Response => new Response('', { status: 503 })

  const need = (what?: CloudSessionNeed) =>
    readFreshKnotportCloudSession(config, ensureActiveKnotportProfile(folder), folder, what)

  /** The next attempt ends only when this is called. */
  function heldAttempt(): PromiseWithResolvers<Response> {
    const attempt = Promise.withResolvers<Response>()
    refresh.mockReturnValueOnce(attempt.promise)
    return attempt
  }

  const blockHost = (): void =>
    setManagedPolicyStateForTests({
      status: 'active',
      policy: {
        requireSignIn: true,
        allowedOrgIds: ['org-other'],
        offlineGraceHours: 72,
        source: 'macos-mdm'
      }
    })

  const RENEWED = { status: 'found', session: { accessToken: 'token-next' } }
  const FAILED = { statusCode: 503 }

  it('is not done for one who no longer wants it, and is there for whoever asks next', async () => {
    const attempt = heldAttempt()
    let next: ReturnType<typeof need> | undefined
    const first = need({
      isWanted: () => {
        expect(refresh).toHaveBeenCalledTimes(1)
        // Right after it is given up, before that is told.
        queueMicrotask(() => (next = need()))
        return false
      }
    })
    attempt.resolve(unavailable())
    await expect(first).rejects.toMatchObject(FAILED)
    await expect(next).resolves.toMatchObject(RENEWED)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('is done, once, while anyone who shares it still wants it', async () => {
    const attempt = heldAttempt()
    const gone = need({ isWanted: () => false })
    const staying = need()
    attempt.resolve(unavailable())
    await expect(staying).resolves.toMatchObject(RENEWED)
    await expect(gone).resolves.toMatchObject(RENEWED)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  describe.each([
    ['a sign-out has begun', startKnotportCloudSignOut, 'sign-out', 'policy-refresh'],
    ['a policy blocks this host', blockHost, 'policy-refresh', 'sign-out']
  ] as const)('once %s', (_name, begin, itsOwn, another) => {
    it('is not done for anyone else, whether they asked before or after', async () => {
      const attempt = heldAttempt()
      const before = need()
      begin()
      const others = [before, need(), need({ partOf: another })]
      const failed = others.map((other) => expect(other).rejects.toMatchObject(FAILED))
      attempt.resolve(unavailable())
      await Promise.all(failed)
      expect(refresh).toHaveBeenCalledTimes(1)
    })

    it('is done, once, for the request that is part of it', async () => {
      const attempt = heldAttempt()
      const before = need()
      begin()
      const own = need({ partOf: itsOwn })
      attempt.resolve(unavailable())
      await expect(own).resolves.toMatchObject(RENEWED)
      await before
      expect(refresh).toHaveBeenCalledTimes(2)
    })

    it('is not done even for that when its caller has gone', async () => {
      const attempt = heldAttempt()
      begin()
      const own = need({ partOf: itsOwn, isWanted: () => false })
      attempt.resolve(unavailable())
      await expect(own).rejects.toMatchObject(FAILED)
      expect(refresh).toHaveBeenCalledTimes(1)
    })
  })

  it('is done for reading the account’s rights, which can lift the policy', async () => {
    blockHost()
    refresh.mockResolvedValueOnce(unavailable())
    await expect(refreshCurrentKnotportProfileAuth(folder)).resolves.toMatchObject({
      status: 'refreshed'
    })
  })

  it('is done again for whoever signs in after a sign-out', async () => {
    const account = new KnotportAccountService({
      openBrowser: () => Promise.resolve(),
      userDataPath: () => folder
    })
    await account.signOut()
    signInToCloud(folder, 'account-a', 'token-old', EXPIRED)
    refresh.mockResolvedValueOnce(unavailable())
    await expect(need()).resolves.toMatchObject(RENEWED)
  })

  it('keeps the tokens of an attempt that was answered after the sign-out began', async () => {
    const attempt = heldAttempt()
    const before = need()
    startKnotportCloudSignOut()
    attempt.resolve(answer('token-next'))
    await before
    // The sign-out revokes the ones that count, not those already spent.
    const { profile } = ensureActiveKnotportProfile(folder)
    expect(readCloudSession(profile.id, folder)).toMatchObject({
      status: 'found',
      session: { refreshToken: 'refresh-of-token-next' }
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('is not done after an unanswered attempt either, when the sign-out began meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    refresh.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    const before = expect(need()).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(AMBIGUOUS_REFRESH_REPLAY_DELAY_MS - 1)
    startKnotportCloudSignOut()
    await vi.advanceTimersByTimeAsync(1)
    await before
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
