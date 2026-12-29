import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ArtifactBlobMismatchError } from './network-artifact-client'
import { NetworkTermsUnavailableError } from './network-cloud-request'
import { createNetworkGrantClient } from './network-grant-client'
import { createNetworkTermsClient, type GovernancePolicyInput } from './network-terms-client'
import { grantFixture, negotiationFixture } from './network-grant.test-support'
import { UcpCloudRequestError } from './ucp-cloud-client'

const AUTH = { baseUrl: 'https://cloud.example.test/', accessToken: 'session-token' }
const BASE = 'https://cloud.example.test/v1/cloud/network'

type Call = { url: string; init: RequestInit }

function fakeFetch(respond: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchImpl: typeof globalThis.fetch = async (input, init) => {
    const call = { url: String(input), init: init ?? {} }
    calls.push(call)
    return respond(call)
  }
  return { calls, fetchImpl }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })
}

const headerOf = (call: Call | undefined, name: string): string | null =>
  new Headers(call?.init.headers).get(name)
const bodyOf = (call: Call | undefined): unknown => JSON.parse(String(call?.init.body))

describe('typed terms client', () => {
  it('opens with the session bearer, no redirects, and tells a replay apart', async () => {
    const { calls, fetchImpl } = fakeFetch(() => json(201, negotiationFixture()))
    const client = createNetworkTermsClient(fetchImpl)
    const body = {
      client_operation_id: 'op-1',
      expected_version: 0 as const,
      typed_terms: { access_mode: 'pull', price_minor: 0 }
    }
    const opened = await client.open(AUTH, 'res/1', body)
    expect(opened.created).toBe(true)
    expect(calls[0]?.url).toBe(`${BASE}/resources/res%2F1/negotiations`)
    expect(calls[0]?.init.method).toBe('POST')
    expect(calls[0]?.init.redirect).toBe('error')
    expect(headerOf(calls[0], 'authorization')).toBe('Bearer session-token')
    expect(bodyOf(calls[0])).toEqual(body)

    const replay = createNetworkTermsClient(
      fakeFetch(() => json(200, negotiationFixture())).fetchImpl
    )
    expect((await replay.open(AUTH, 'res-1', body)).created).toBe(false)
  })

  it('gives up a read that is called off, whether or not the server ever answers', async () => {
    const asked: AbortSignal[] = []
    const client = createNetworkTermsClient(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init!.signal!
          asked.push(signal)
          signal.addEventListener('abort', () => reject(signal.reason))
        })
    )
    const caller = new AbortController()
    const read = client.get(AUTH, 'res-1', 'neg-1', caller.signal)
    await Promise.resolve()
    expect(asked.map(({ aborted }) => aborted)).toEqual([false])
    caller.abort()
    await expect(read).rejects.toBe(caller.signal.reason)
  })

  it('sends each decision to its own route with the version and digest it read', async () => {
    const { calls, fetchImpl } = fakeFetch(() => json(200, negotiationFixture()))
    const client = createNetworkTermsClient(fetchImpl)
    const decision = {
      client_operation_id: 'op-2',
      expected_version: 3,
      terms_sha256: 'e'.repeat(64)
    }
    await client.decide(AUTH, 'res-1', 'neg-1', 'accept', decision)
    await client.decide(AUTH, 'res-1', 'neg-1', 'withdraw', decision)
    await client.counterOffer(AUTH, 'res-1', 'neg-1', {
      client_operation_id: 'op-3',
      expected_version: 3,
      typed_terms: { access_mode: 'pull', price_minor: 0 }
    })
    await client.approve(AUTH, 'res-1', 'neg-1', {
      ...decision,
      override_terms: { duration_seconds: 86_400 },
      owner_mandate_signature: 'sig',
      device_id: 'dev-1',
      signed_at: '2026-12-25T10:00:00Z',
      nonce: 'n-1'
    })
    expect(calls.map((call) => call.url.slice(BASE.length))).toEqual([
      '/resources/res-1/negotiations/neg-1/accept',
      '/resources/res-1/negotiations/neg-1/withdraw',
      // A counter goes to its own route, so the server records a counter_offer, not an offer.
      '/resources/res-1/negotiations/neg-1/counter-offers',
      '/resources/res-1/negotiations/neg-1/approve'
    ])
    expect(bodyOf(calls[3])).toMatchObject({
      expected_version: 3,
      terms_sha256: 'e'.repeat(64),
      override_terms: { duration_seconds: 86_400 },
      owner_mandate_signature: 'sig'
    })
  })

  it('reads the nulls the server sends for revisions and share links', async () => {
    const revision = {
      event_id: 'evt-1',
      version: null,
      kind: 'opened',
      from_state: null,
      to_state: 'negotiating',
      actor_account_id: null,
      typed_terms: null,
      terms_sha256: null,
      message_text: '',
      signature_verified: false,
      created_at: '2026-12-25T10:00:00Z'
    }
    const share = {
      resource_id: 'res-1',
      latest_artifact_version_id: 'ver-7',
      latest_version_label: '1.2.0',
      manifest_digest: 'a'.repeat(64),
      lens: null
    }
    const { fetchImpl } = fakeFetch((call) =>
      call.url.includes('/share-resolve/')
        ? json(200, share)
        : json(200, negotiationFixture({ revisions: [revision] }))
    )
    const client = createNetworkTermsClient(fetchImpl)
    const read = await client.get(AUTH, 'res-1', 'neg-1')
    expect(read.revisions[0]).toMatchObject({ actor_account_id: null, typed_terms: null })
    const resolved = await client.shareResolve(AUTH, 'res-1')
    expect(resolved.latest_artifact_version_id).toBe('ver-7')
    const unpublished = createNetworkTermsClient(
      fakeFetch(() => json(200, { resource_id: 'res-2', latest_artifact_version_id: null }))
        .fetchImpl
    )
    expect((await unpublished.shareResolve(AUTH, 'res-2')).latest_artifact_version_id).toBeNull()
  })

  it('keeps the status and code of a refusal, and reads a missing route as unsupported', async () => {
    const stale = createNetworkTermsClient(
      fakeFetch(() => json(409, { error: { code: 'VERSION_CONFLICT', message: 'stale' } }))
        .fetchImpl
    )
    const refusal = await stale.get(AUTH, 'res-1', 'neg-1').catch((error: unknown) => error)
    expect(refusal).toBeInstanceOf(UcpCloudRequestError)
    expect(refusal).toMatchObject({ statusCode: 409 })

    const old = createNetworkTermsClient(fakeFetch(() => json(404, {})).fetchImpl)
    await expect(old.listPending(AUTH)).rejects.toBeInstanceOf(NetworkTermsUnavailableError)
  })

  it('reads and writes the governance policy and the pending page', async () => {
    const policy: GovernancePolicyInput = {
      governance_mode: 'auto_within_policy',
      auto_max_risk_tier: 'R1',
      auto_max_daily_quota: 50,
      auto_allowed_audience: 'contacts',
      auto_max_duration_seconds: 86_400
    }
    const { calls, fetchImpl } = fakeFetch((call) =>
      call.url.includes('/pending')
        ? json(200, { items: [], limit: 30, offset: 0 })
        : json(200, policy)
    )
    const client = createNetworkTermsClient(fetchImpl)
    expect(await client.setPolicy(AUTH, 'res-1', policy)).toEqual(policy)
    expect(calls[0]?.init.method).toBe('PUT')
    expect(calls[0]?.url).toBe(`${BASE}/resources/res-1/governance`)
    await client.listPending(AUTH, { limit: 30, offset: 0 })
    expect(calls[1]?.url).toBe(`${BASE}/governance/pending?limit=30&offset=0`)
  })
})

describe('grant client', () => {
  it('lists by role and sends Idempotency-Key with an invocation', async () => {
    const receipt = {
      invocation_id: 'inv-1',
      grant_id: 'grant-1',
      resource_id: 'res-1',
      manifest_digest: 'a'.repeat(64),
      operation_id: 'render',
      status: 'admitted',
      remaining_daily_quota: 99
    }
    const { calls, fetchImpl } = fakeFetch((call) =>
      call.url.endsWith('/invoke') ? json(200, receipt) : json(200, { grants: [grantFixture()] })
    )
    const client = createNetworkGrantClient(fetchImpl)
    const page = await client.list(AUTH, { role: 'granted_to_me', resourceId: 'res-1' })
    expect(page.grants[0]?.id).toBe('grant-1')
    expect(calls[0]?.url).toBe(`${BASE}/grants?role=granted_to_me&resource_id=res-1`)
    const admitted = await client.invoke(
      AUTH,
      'grant-1',
      { operation_id: 'render', input: { page: 1 } },
      'idem-1'
    )
    expect(admitted.binding).toBeNull()
    expect(headerOf(calls[1], 'idempotency-key')).toBe('idem-1')
    expect(bodyOf(calls[1])).toEqual({ operation_id: 'render', input: { page: 1 } })
  })

  it('reads a binding without a lease, which the server sends when no egress is allowed', async () => {
    const receipt = {
      invocation_id: 'inv-2',
      grant_id: 'grant-1',
      resource_id: 'res-1',
      manifest_digest: 'a'.repeat(64),
      operation_id: 'render',
      status: 'admitted',
      remaining_daily_quota: 98,
      remaining_total_quota: null,
      binding: {
        audience: 'https://api.example.com',
        transport: 'https',
        lease: null,
        expires_at: null
      }
    }
    const client = createNetworkGrantClient(fakeFetch(() => json(200, receipt)).fetchImpl)
    const admitted = await client.invoke(
      AUTH,
      'grant-1',
      { operation_id: 'render', input: {} },
      'idem-2'
    )
    expect(admitted.binding).toEqual({
      audience: 'https://api.example.com',
      transport: 'https',
      lease: null,
      expires_at: null
    })
    expect(admitted.remaining_total_quota).toBeNull()
  })

  it('passes a revocation reason and surfaces 403 and 429 with retry-after', async () => {
    const { calls, fetchImpl } = fakeFetch((call) => {
      if (call.url.endsWith('/revoke')) {
        return json(200, grantFixture({ status: 'revoked' }))
      }
      if (call.url.endsWith('/pause')) {
        return json(403, { error: { code: 'GRANT_REVOKED' } })
      }
      return json(429, { error: { code: 'QUOTA_EXHAUSTED' } }, { 'retry-after': '30' })
    })
    const client = createNetworkGrantClient(fetchImpl)
    expect((await client.revoke(AUTH, 'grant-1', 'done')).status).toBe('revoked')
    expect(bodyOf(calls[0])).toEqual({ reason: 'done' })
    await expect(client.pause(AUTH, 'grant-1')).rejects.toMatchObject({ statusCode: 403 })
    await expect(client.exchangeToken(AUTH, 'grant-1')).rejects.toMatchObject({
      statusCode: 429,
      retryAfterSeconds: 30
    })
  })

  it('pulls a blob with the grant bearer and refuses bytes that do not hash to it', async () => {
    const bytes = new TextEncoder().encode('wasm')
    const sha = createHash('sha256').update(bytes).digest('hex')
    const { calls, fetchImpl } = fakeFetch(() => new Response(bytes, { status: 200 }))
    const client = createNetworkGrantClient(fetchImpl)
    const bearer = { baseUrl: AUTH.baseUrl, accessToken: 'grant-bearer-token' }
    expect(await client.pullBlob(bearer, 'res-1', 'ver-1', sha)).toEqual(bytes)
    expect(calls[0]?.url).toBe(`${BASE}/resources/res-1/versions/ver-1/blobs/${sha}`)
    expect(headerOf(calls[0], 'authorization')).toBe('Bearer grant-bearer-token')
    await expect(client.pullBlob(bearer, 'res-1', 'ver-1', 'f'.repeat(64))).rejects.toBeInstanceOf(
      ArtifactBlobMismatchError
    )
    await expect(client.pullBlob(bearer, 'res-1', 'ver-1', sha, 2)).rejects.toThrow(/larger/)
  })
})
