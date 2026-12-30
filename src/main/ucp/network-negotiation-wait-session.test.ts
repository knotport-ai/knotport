// A wait that needs the session renewed first, as the app makes one: the profile, the session store and the
// Network service are the real ones, and the account's event subscription waits for the same renewal.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProfileStoragePaths from '../knotport-profiles/profile-storage-paths'

const profile = vi.hoisted(() => ({ folder: '' }))
vi.mock('../knotport-profiles/profile-storage-paths', async (importOriginal) => ({
  ...(await importOriginal<typeof ProfileStoragePaths>()),
  getProfileUserDataPath: () => profile.folder
}))

import { typedTermsSha256 } from '../../shared/network/network-terms'
import {
  resetManagedPolicyStateForTests,
  setManagedPolicyStateForTests
} from '../knotport-profiles/managed-policy/managed-policy-state'
import { cloudEventAccount, cloudEventConnections } from '../mcp-events/cloud-event-account'
import {
  cloudSessionAnswer,
  signInToCloud,
  useAppFolder
} from '../mcp-events/cloud-sign-in.test-fixture'
import type { McpEventSource } from '../mcp-events/mcp-event-types'
import { setMainHttpClient } from '../network/http-client'
import { createDesktopUcpService } from './desktop-ucp-service'
import { negotiationFixture } from './network-grant.test-support'
import { waitForNegotiation, type NegotiationWait } from './network-negotiation-wait'
import type { UcpService } from './ucp-service'

const EXPIRED = -1
const REFRESH = '/v1/desktop/auth/refresh'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the resolver goes by its account, not by the source.
const SOURCE = {} as McpEventSource

describe('a wait whose session is renewed together with the events’', () => {
  let service: UcpService
  let leaveApp: () => void
  let renewal: PromiseWithResolvers<Response>
  const requested: string[] = []
  const sent = (path: string): number => requested.filter((url) => url.endsWith(path)).length
  /** The command, and the event connection. */
  let command: AbortController
  let events: AbortController

  beforeAll(() => {
    leaveApp = useAppFolder(() => profile.folder)
  })

  afterAll(() => leaveApp())

  beforeEach(async () => {
    profile.folder = await mkdtemp(join(tmpdir(), 'negotiation-wait-session-'))
    vi.stubEnv('KNOTPORT_CLOUD_API_URL', 'http://127.0.0.1:9')
    vi.stubEnv('KNOTPORT_CLOUD_CLIENT_ID', 'test-client')
    requested.length = 0
    renewal = Promise.withResolvers()
    const typed_terms = { access_mode: 'pull', price_minor: 0 }
    const negotiation = negotiationFixture({
      state: 'grant_issued',
      typed_terms,
      terms_sha256: await typedTermsSha256(typed_terms)
    })
    setMainHttpClient({
      fetch: async (input) => {
        requested.push(String(input))
        if (!String(input).endsWith(REFRESH)) {
          return Response.json(negotiation)
        }
        return sent(REFRESH) === 1
          ? renewal.promise
          : Response.json(cloudSessionAnswer('account-a', 'token-next'))
      },
      proxySession: () => null
    })
    signInToCloud(profile.folder, 'account-a', 'token-old', EXPIRED)
    service = createDesktopUcpService()
    command = new AbortController()
    events = new AbortController()
  })

  afterEach(async () => {
    service.dispose()
    setMainHttpClient(null)
    resetManagedPolicyStateForTests()
    vi.unstubAllEnvs()
    await rm(profile.folder, { recursive: true, force: true })
  })

  function wait(timeoutMs: number): Promise<NegotiationWait> {
    return waitForNegotiation({
      read: (ended) =>
        service.network().terms.get({ resourceId: 'res-1', negotiationId: 'neg-1' }, ended),
      signedIn: new AbortController().signal,
      changes: { following: true, onNetworkChanged: () => () => {} },
      timeoutMs,
      signal: command.signal
    })
  }

  /** Both ask, and share the one request that is under way. */
  async function bothAsk(timeoutMs = 60_000) {
    const account = await cloudEventAccount(profile.folder)
    const connection = cloudEventConnections(profile.folder, account!)(
      SOURCE,
      'open',
      events.signal
    )
    connection.catch(() => undefined)
    await vi.waitFor(() => expect(sent(REFRESH)).toBe(1))
    const waited = wait(timeoutMs)
    waited.catch(() => undefined)
    return { connection, waited }
  }

  /** The first try fails, and whatever was going to follow has. */
  async function failRenewal(): Promise<void> {
    renewal.resolve(new Response('', { status: 503 }))
    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  it.each([
    ['the command was interrupted', 60_000, () => command.abort()],
    ['its time ran out', 20, () => undefined]
  ])('does not try again once %s and the events ended', async (_name, timeoutMs, end) => {
    const { connection, waited } = await bothAsk(timeoutMs)
    events.abort()
    end()
    await expect(waited).rejects.toThrow('did not answer in the time given')
    await failRenewal()
    await connection.catch(() => undefined)
    expect(requested).toHaveLength(1)
  })

  it('does not try again once a policy blocks this host, though both still wait', async () => {
    const { connection, waited } = await bothAsk()
    setManagedPolicyStateForTests({
      status: 'active',
      policy: {
        requireSignIn: true,
        allowedOrgIds: ['org-other'],
        offlineGraceHours: 72,
        source: 'macos-mdm'
      }
    })
    await failRenewal()
    await expect(waited).rejects.toMatchObject({ statusCode: 503 })
    await expect(connection).rejects.toMatchObject({ statusCode: 503 })
    expect(requested).toHaveLength(1)
  })

  it('tries again while the command still waits, and answers it', async () => {
    const { waited } = await bothAsk()
    events.abort()
    await failRenewal()
    await expect(waited).resolves.toMatchObject({ outcome: 'settled' })
    expect(sent(REFRESH)).toBe(2)
  })
})
