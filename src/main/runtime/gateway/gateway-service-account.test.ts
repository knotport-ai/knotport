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
import { readGatewayServiceAccount } from './gateway-service-account'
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
})
