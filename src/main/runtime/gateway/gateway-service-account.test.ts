import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { installFakeAppEnvironment } from '../../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { cacheMemoryKnotportCloudSession } from '../../knotport-profiles/cloud-session/profile-cloud-session-store'
import {
  ensureActiveKnotportProfile,
  writeProfileIndex
} from '../../knotport-profiles/profile-index-store'
import { getKnotportProfileIndexPath } from '../../knotport-profiles/profile-storage-paths'
import { KNOTPORT_CLOUD_SERVICE_ORIGIN } from '../../../shared/network/knotport-cloud-service-origin'
import { readGatewayServiceAccount, requestGatewayAllowance } from './gateway-service-account'
import {
  readGatewayServiceAvailability,
  resetGatewayAvailabilityForTests
} from './gateway-service-availability'
import { saveGatewayServiceKey } from './gateway-service-key-store'

const ACCOUNT_BODY = {
  v: 1,
  plan: {
    id: 'free',
    name: 'Free',
    monthlyBytes: 2147483648,
    rateBytesPerSec: 524288,
    maxHosts: 2,
    maxPhonesPerHost: 4,
    maxFileBytes: 5242880,
    paid: false,
    priceLabel: ''
  },
  plans: [],
  upgradeUrl: null,
  quotaState: 'ok',
  monthUsedBytes: 1024,
  computers: 1,
  degraded: false,
  suspended: false
}

describe('readGatewayServiceAccount', () => {
  const dirs: string[] = []

  function seedSignedInUserData(relayEntitled = true): string {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-gateway-account-'))
    dirs.push(dir)
    const active = ensureActiveKnotportProfile(dir)
    writeProfileIndex(getKnotportProfileIndexPath(dir), {
      ...active.index,
      profiles: active.index.profiles.map((profile) =>
        profile.id === active.profile.id
          ? {
              ...profile,
              kind: 'cloud-linked' as const,
              cloud: {
                userId: 'user-1',
                cloudProfileId: 'profile-1',
                email: 'user@example.com',
                linkedAt: Date.now()
              }
            }
          : profile
      )
    })
    cacheMemoryKnotportCloudSession(
      active.profile.id,
      dir,
      {
        accessToken: 'CLOUD_PRIMARY_ACCESS_TOKEN_SECRET',
        refreshToken: 'CLOUD_PRIMARY_REFRESH_TOKEN_SECRET',
        expiresAt: Date.now() + 30 * 60_000,
        capabilities: { flags: { 'relay.use': relayEntitled }, refreshedAt: Date.now() },
        identity: { userId: 'user-1', cloudProfileId: 'profile-1' }
      },
      'memory-only'
    )
    return dir
  }

  afterEach(() => {
    installFakeAppEnvironment()
    resetGatewayAvailabilityForTests()
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('mints a kgw2 relayToken via apiBaseUrl and sends only that relayToken to Knotport Gateway', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(true)
    const requests: { url: string; auth: string | null; body: unknown }[] = []

    const result = await readGatewayServiceAccount('knotport', userDataPath, {
      env: {},
      fetchImpl: async (input, init) => {
        const url = String(input)
        const auth = new Headers(init?.headers).get('authorization')
        const body = init?.body ? JSON.parse(String(init.body)) : null
        requests.push({ url, auth, body })
        if (url === `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/relay-token`) {
          return new Response(
            JSON.stringify({
              relayToken: 'kgw2.v1.scoped_payload.scoped_sig',
              expiresAt: '2027-01-01T00:15:00Z'
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === 'https://relay.knotport.com/v1/account') {
          return new Response(JSON.stringify(ACCOUNT_BODY), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
        }
        return new Response('unexpected', { status: 500 })
      }
    })

    expect(result).toMatchObject({ ok: true, account: { plan: { id: 'free' }, computers: 1 } })
    expect(requests).toHaveLength(2)
    expect(requests[0]).toMatchObject({
      url: `${KNOTPORT_CLOUD_SERVICE_ORIGIN}/v1/desktop/auth/relay-token`,
      auth: 'Bearer CLOUD_PRIMARY_ACCESS_TOKEN_SECRET',
      body: { gatewayOrigin: 'https://relay.knotport.com' }
    })
    expect(requests[1]).toEqual({
      url: 'https://relay.knotport.com/v1/account',
      auth: 'Bearer kgw2.v1.scoped_payload.scoped_sig',
      body: null
    })
  })

  it('never sends KnotportCloudSession.accessToken to a custom gateway URL and classifies 401/403/429/503 distinctly', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(true)
    const seenAuthHeaders: string[] = []

    // Without a saved kgk_ key, custom gateway returns gateway-unauthorized with zero HTTP requests.
    const withoutKey = await readGatewayServiceAccount(
      'https://custom-gateway.example.com',
      userDataPath,
      {
        env: {},
        fetchImpl: async (_url, init) => {
          seenAuthHeaders.push(new Headers(init?.headers).get('authorization') ?? '')
          return new Response('{}', { status: 200 })
        }
      }
    )
    expect(withoutKey).toEqual({ ok: false, reason: 'gateway-unauthorized' })
    expect(seenAuthHeaders).toEqual([])

    // With a saved kgk_ key, only the kgk_ key is sent; 401 maps to gateway-unauthorized (never signed-out).
    saveGatewayServiceKey(userDataPath, 'kgk_custom_operator_key_99')
    for (const [status, body, expectedReason] of [
      [401, { error: 'invalid_credential' }, 'gateway-unauthorized'],
      [403, { error: 'forbidden' }, 'forbidden'],
      [429, { error: 'rate_limited' }, 'rate-limited'],
      [503, { error: 'unavailable' }, 'unreachable']
    ] as const) {
      const answer = await readGatewayServiceAccount(
        'https://custom-gateway.example.com',
        userDataPath,
        {
          env: {},
          fetchImpl: async (_url, init) => {
            seenAuthHeaders.push(new Headers(init?.headers).get('authorization') ?? '')
            return new Response(JSON.stringify(body), {
              status,
              headers: { 'content-type': 'application/json' }
            })
          }
        }
      )
      expect(answer).toEqual({ ok: false, reason: expectedReason })
    }
    expect(seenAuthHeaders.every((header) => header === 'Bearer kgk_custom_operator_key_99')).toBe(
      true
    )
    expect(
      seenAuthHeaders.some((header) => header.includes('CLOUD_PRIMARY_ACCESS_TOKEN_SECRET'))
    ).toBe(false)
  })

  it('distinguishes device-unconfirmed 403 and rate-limited 429 during managed relay token minting', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(true)

    const unconfirmed = await readGatewayServiceAccount('knotport', userDataPath, {
      env: {},
      fetchImpl: async () =>
        new Response(JSON.stringify({ code: 'DEVICE_UNCONFIRMED' }), {
          status: 403,
          headers: { 'content-type': 'application/json' }
        })
    })
    expect(unconfirmed).toEqual({ ok: false, reason: 'device-unconfirmed' })

    const rateLimited = await readGatewayServiceAccount('knotport', userDataPath, {
      env: {},
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'rate_limited' }), {
          status: 429,
          headers: { 'content-type': 'application/json' }
        })
    })
    expect(rateLimited).toEqual({ ok: false, reason: 'rate-limited' })
  })

  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    })
  const networkError = (code: string): TypeError =>
    new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
  const minted = (): Response =>
    json({ relayToken: 'kgw2.v1.scoped_payload.scoped_sig', expiresAt: '2027-01-01T00:15:00Z' })

  it('tells a service that has not opened from a computer that is offline and from a bad moment', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(true)
    const read = (mint: () => Response, account: () => Response = () => json(ACCOUNT_BODY)) =>
      readGatewayServiceAccount('knotport', userDataPath, {
        env: {},
        fetchImpl: async (input) => (String(input).includes('/v1/account') ? account() : mint())
      })
    const fail = (error: Error) => (): Response => {
      throw error
    }

    for (const [answer, reason] of [
      [read(() => json({}, 404)), 'not-available'],
      [read(() => json({ code: 'RELAY_TOKEN_SIGNER_UNCONFIGURED' }, 503)), 'not-available'],
      [read(() => json({ code: 'unavailable' }, 503)), 'unreachable'],
      [read(fail(networkError('ENOTFOUND'))), 'offline'],
      [read(fail(networkError('ECONNREFUSED'))), 'offline'],
      [read(fail(new DOMException('late', 'TimeoutError'))), 'unreachable'],
      [read(minted, fail(networkError('ENOTFOUND'))), 'not-available'],
      [read(minted, fail(networkError('ECONNREFUSED'))), 'unreachable'],
      [read(minted, () => json({}, 502)), 'unreachable']
    ] as const) {
      expect(await answer).toEqual({ ok: false, reason })
    }

    // A name that does not resolve is a wrong address, not a service that will open later.
    saveGatewayServiceKey(userDataPath, 'kgk_custom_operator_key_99')
    expect(
      await readGatewayServiceAccount('https://custom-gateway.example.com', userDataPath, {
        env: {},
        fetchImpl: async () => fail(networkError('ENOTFOUND'))()
      })
    ).toEqual({ ok: false, reason: 'unreachable' })
  })

  it('without the relay permission, asks whether the service is open before blaming the account', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(false)
    const read = (keys: unknown[]) => {
      resetGatewayAvailabilityForTests()
      const urls: string[] = []
      return readGatewayServiceAccount('knotport', userDataPath, {
        env: {},
        fetchImpl: async (input) => {
          urls.push(new URL(String(input)).pathname)
          return String(input).includes('.well-known') ? json({ keys }) : minted()
        }
      }).then((result) => ({ result, urls }))
    }
    expect(await read([])).toEqual({
      result: { ok: false, reason: 'not-available' },
      urls: ['/.well-known/knotport-relay-keys.json']
    })
    expect((await read([{ kid: 'k1' }])).result).toEqual({ ok: false, reason: 'forbidden' })
  })

  it('judges availability from Knotport Cloud alone and remembers the answer', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const signedIn = seedSignedInUserData(true)
    const urls: string[] = []
    let now = 1_000
    let answer = (): Response => json({ keys: [{ kid: 'k1', alg: 'EdDSA', pubB64: 'x' }] })
    const read = (userDataPath = signedIn) =>
      readGatewayServiceAvailability(userDataPath, {
        env: {},
        now: () => now,
        fetchImpl: async (input) => {
          urls.push(String(input))
          return answer()
        }
      })

    expect(await read()).toBe('available')
    answer = () => json({ keys: [] })
    expect(await read()).toBe('available')
    expect(urls).toEqual([`${KNOTPORT_CLOUD_SERVICE_ORIGIN}/.well-known/knotport-relay-keys.json`])

    now += 10 * 60_000
    expect(await read()).toBe('not-available')
    now += 10 * 60_000
    answer = () => json({}, 404)
    expect(await read()).toBe('not-available')
    now += 10 * 60_000
    answer = () => {
      throw networkError('ENOTFOUND')
    }
    expect(await read()).toBe('unknown')
    answer = () => json({ keys: [{ kid: 'k1' }] })
    expect(await read()).toBe('unknown')
    now += 30_000
    expect(await read()).toBe('available')
    expect(urls.every((url) => url.startsWith(KNOTPORT_CLOUD_SERVICE_ORIGIN))).toBe(true)

    // An account without the permission is answered without any request.
    const requests = urls.length
    expect(await read(seedSignedInUserData(false))).toBe('not-available')
    expect(urls).toHaveLength(requests)
  })

  it('asks for more with the scoped token and tells the refusals apart', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(true)
    const calls: { method: string; url: string; auth: string | null }[] = []
    const ask = (response: Response) =>
      requestGatewayAllowance('knotport', userDataPath, {
        env: {},
        fetchImpl: async (input, init) => {
          if (String(input).endsWith('/relay-token')) {
            return minted()
          }
          calls.push({
            method: init?.method ?? 'GET',
            url: String(input),
            auth: new Headers(init?.headers).get('authorization')
          })
          return response
        }
      })
    const moreRequest = {
      status: 'pending',
      requestedAt: 1_766_300_000_000,
      decidedAt: null,
      planId: 'free',
      usedBytes: 2147483648,
      computers: 2
    }

    expect(await ask(json({ v: 1, moreRequest, canRequestMore: false }))).toEqual({
      ok: true,
      moreRequest,
      canRequestMore: false
    })
    expect(calls).toEqual([
      {
        method: 'POST',
        url: 'https://relay.knotport.com/v1/account/request-more',
        auth: 'Bearer kgw2.v1.scoped_payload.scoped_sig'
      }
    ])
    for (const [status, error, reason] of [
      [403, 'requests_closed', 'requests-closed'],
      [403, 'account_suspended', 'account-suspended'],
      [429, 'request_cooldown', 'cooldown'],
      [429, 'rate_limited', 'rate-limited'],
      [503, 'unavailable', 'unreachable']
    ] as const) {
      expect(await ask(json({ error }, status))).toEqual({ ok: false, reason })
    }
    expect(await ask(json({ v: 1 }))).toEqual({ ok: false, reason: 'unreachable' })
  })

  it('reads the request, limit and plan end the account answer carries', async () => {
    installFakeAppEnvironment({ isPackaged: () => true })
    const userDataPath = seedSignedInUserData(true)
    const read = async (extra: Record<string, unknown>) => {
      const result = await readGatewayServiceAccount('knotport', userDataPath, {
        env: {},
        fetchImpl: async (input) =>
          String(input).includes('/v1/account') ? json({ ...ACCOUNT_BODY, ...extra }) : minted()
      })
      return result.ok ? result.account : null
    }
    expect(
      await read({
        canRequestMore: true,
        computerLimitReached: true,
        planExpiresAt: 1_800_000_000_000,
        moreRequest: { status: 'declined', requestedAt: 5, decidedAt: 9 }
      })
    ).toMatchObject({
      canRequestMore: true,
      computerLimitReached: true,
      planExpiresAt: 1_800_000_000_000,
      moreRequest: { status: 'declined', requestedAt: 5, decidedAt: 9 }
    })
    // An older gateway says none of this, and a malformed request is dropped on its own.
    expect(await read({ moreRequest: { status: 'soon' } })).toMatchObject({
      canRequestMore: false,
      computerLimitReached: false,
      planExpiresAt: null,
      moreRequest: null
    })
  })
})
