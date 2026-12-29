import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { canonicalJson } from '../../shared/network/artifact-canonical-json'
import { TermsError, ucpMandateMessage } from '../../shared/network/network-terms'
import type { SyncAuth } from '../people/people-sync-client'
import { negotiationFixture } from './network-grant.test-support'
import {
  NegotiationChangedError,
  TermsDigestMismatchError,
  createNetworkNegotiationService
} from './network-negotiation-service'
import type { NetworkTermsClient } from './network-terms-client'
import { MandateDeviceUnavailableError, type MandateDevice } from './ucp-mandate-signer'
import { TypedNegotiationWire } from '../../shared/network/network-grant-wire'

const AUTH: SyncAuth = { baseUrl: 'https://cloud.example.test', accessToken: 'session' }
const digest = (terms: Record<string, unknown>) =>
  createHash('sha256').update(canonicalJson(terms)).digest('hex')

function negotiation(terms: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return TypedNegotiationWire.parse(
    negotiationFixture({ typed_terms: terms, terms_sha256: digest(terms), ...overrides })
  )
}

/** Terms exactly as the server stores and returns them: all sixteen fields, normalized. */
const WIDE = {
  schema: 'com.knotport.terms/1',
  artifact_version_id: '7f1c2e9a-0b3d-4c5e-8f6a-1b2c3d4e5f60',
  version_label: '1.2.0',
  manifest_digest: 'a'.repeat(64),
  access_mode: 'both',
  allowed_operations: ['render', 'summarize'],
  quota_requests_per_day: 500,
  quota_total_requests: null,
  rate_limit_rpm: null,
  data_retention: 'unspecified',
  attribution_required: false,
  allowed_egress_domains: [],
  duration_seconds: 604_800,
  grant_expires_at: null,
  price_minor: 0,
  currency: 'USD'
}
const PINS = { expectedVersion: 4, termsSha256: digest(WIDE) }

function fakeClient(current = negotiation(WIDE, { version: 4 })) {
  const client = {
    open: vi.fn<NetworkTermsClient['open']>(async (_auth, _resource, body) => ({
      negotiation: negotiation(body.typed_terms),
      created: true
    })),
    get: vi.fn<NetworkTermsClient['get']>(async () => current),
    counterOffer: vi.fn<NetworkTermsClient['counterOffer']>(async () => current),
    decide: vi.fn<NetworkTermsClient['decide']>(async () => current),
    approve: vi.fn<NetworkTermsClient['approve']>(async () => current),
    getPolicy: vi.fn<NetworkTermsClient['getPolicy']>(),
    setPolicy: vi.fn<NetworkTermsClient['setPolicy']>(),
    listPending: vi.fn<NetworkTermsClient['listPending']>(),
    shareResolve: vi.fn<NetworkTermsClient['shareResolve']>()
  } satisfies NetworkTermsClient
  return client
}

function ed25519Device(): MandateDevice & { verifyWith: (m: Uint8Array, s: string) => boolean } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    deviceId: 'dev-1',
    sign: (message) => sign(null, message, privateKey).toString('base64url'),
    verifyWith: (message, signature) =>
      verify(null, message, publicKey, Buffer.from(signature, 'base64url'))
  }
}

describe('typed negotiation service', () => {
  it('opens zero-amount terms pinned to the version and checks the returned digest', async () => {
    const client = fakeClient()
    const service = createNetworkNegotiationService({ resolveAuth: async () => AUTH }, client)
    const opened = await service.open({
      resourceId: 'res-1',
      terms: { artifactVersionId: 'ver-1', accessMode: 'pull', quotaRequestsPerDay: 20 }
    })
    expect(opened.created).toBe(true)
    const body = client.open.mock.calls[0]?.[2]
    expect(body).toMatchObject({
      expected_version: 0,
      typed_terms: { artifact_version_id: 'ver-1', access_mode: 'pull', price_minor: 0 }
    })
    expect(body?.client_operation_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('accepts the latest version with its digest for CAS', async () => {
    const client = fakeClient()
    const service = createNetworkNegotiationService({ resolveAuth: async () => AUTH }, client)
    await service.accept({ resourceId: 'res-1', negotiationId: 'neg-1' })
    expect(client.decide.mock.calls[0]?.slice(1, 4)).toEqual(['res-1', 'neg-1', 'accept'])
    expect(client.decide.mock.calls[0]?.[4]).toMatchObject({
      expected_version: 4,
      terms_sha256: digest(WIDE)
    })
  })

  it('agrees to nothing when the server digest does not match its terms', async () => {
    const tampered = negotiation(WIDE, { terms_sha256: 'f'.repeat(64) })
    const client = fakeClient(tampered)
    const service = createNetworkNegotiationService({ resolveAuth: async () => AUTH }, client)
    await expect(
      service.accept({ resourceId: 'res-1', negotiationId: 'neg-1' })
    ).rejects.toBeInstanceOf(TermsDigestMismatchError)
    expect(client.decide).not.toHaveBeenCalled()
  })

  it('narrows with presets, sends the read digest and signs the narrowed one', async () => {
    const client = fakeClient()
    const device = ed25519Device()
    const service = createNetworkNegotiationService(
      { resolveAuth: async () => AUTH, resolveMandateDevice: async () => device },
      client
    )
    await service.approve({
      resourceId: 'res-1',
      negotiationId: 'neg-1',
      ...PINS,
      presets: ['day', 'fifty_per_day']
    })
    const body = client.approve.mock.calls[0]?.[3]
    const narrowed = { ...WIDE, duration_seconds: 86_400, quota_requests_per_day: 50 }
    expect(body).toMatchObject({
      expected_version: 4,
      terms_sha256: digest(WIDE),
      override_terms: { duration_seconds: 86_400, quota_requests_per_day: 50 },
      device_id: 'dev-1'
    })
    expect(body?.signed_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    const message = ucpMandateMessage({
      negotiation_id: 'neg-1',
      resource_id: 'res-1',
      manifest_digest: 'a'.repeat(64),
      terms_sha256: digest(narrowed),
      grantee_account_id: 'acct-2',
      decision: 'approve',
      device_id: 'dev-1',
      signed_at: body?.signed_at ?? '',
      nonce: body?.nonce ?? ''
    })
    expect(device.verifyWith(message, body?.owner_mandate_signature ?? '')).toBe(true)
  })

  it('refuses to approve without a confirmed device, or a narrowing that sets a price', async () => {
    const client = fakeClient()
    const unsigned = createNetworkNegotiationService({ resolveAuth: async () => AUTH }, client)
    await expect(
      unsigned.approve({ resourceId: 'res-1', negotiationId: 'neg-1', ...PINS })
    ).rejects.toBeInstanceOf(MandateDeviceUnavailableError)
    const signed = createNetworkNegotiationService(
      { resolveAuth: async () => AUTH, resolveMandateDevice: async () => ed25519Device() },
      client
    )
    await expect(
      signed.approve({
        resourceId: 'res-1',
        negotiationId: 'neg-1',
        ...PINS,
        override: { price_minor: 100 }
      })
    ).rejects.toBeInstanceOf(TermsError)
    expect(client.approve).not.toHaveBeenCalled()
  })

  it('never signs a counter-offer that landed after the card was read', async () => {
    // The owner read version 4; a counter-offer moved it to version 5 with other terms.
    const moved = { ...WIDE, quota_requests_per_day: 5_000 }
    const client = fakeClient(negotiation(moved, { version: 5 }))
    const device = { ...ed25519Device(), sign: vi.fn(() => 'unused') }
    const service = createNetworkNegotiationService(
      { resolveAuth: async () => AUTH, resolveMandateDevice: async () => device },
      client
    )
    const approve = service.approve({ resourceId: 'res-1', negotiationId: 'neg-1', ...PINS })
    await expect(approve).rejects.toBeInstanceOf(NegotiationChangedError)
    await expect(approve).rejects.toThrow('(409)')
    // Same version number, different terms: the digest pin refuses it too.
    const sameVersion = fakeClient(negotiation(moved, { version: 4 }))
    await expect(
      createNetworkNegotiationService(
        { resolveAuth: async () => AUTH, resolveMandateDevice: async () => device },
        sameVersion
      ).approve({ resourceId: 'res-1', negotiationId: 'neg-1', ...PINS })
    ).rejects.toBeInstanceOf(NegotiationChangedError)
    expect(device.sign).not.toHaveBeenCalled()
    expect(client.approve).not.toHaveBeenCalled()
    expect(sameVersion.approve).not.toHaveBeenCalled()
  })

  it('sends the pinned version and digest for the server CAS, without an override', async () => {
    const client = fakeClient()
    const device = ed25519Device()
    const service = createNetworkNegotiationService(
      { resolveAuth: async () => AUTH, resolveMandateDevice: async () => device },
      client
    )
    await service.approve({ resourceId: 'res-1', negotiationId: 'neg-1', ...PINS })
    const body = client.approve.mock.calls[0]?.[3]
    expect(body).toMatchObject({ expected_version: 4, terms_sha256: digest(WIDE) })
    expect(body).not.toHaveProperty('override_terms')
    const message = ucpMandateMessage({
      negotiation_id: 'neg-1',
      resource_id: 'res-1',
      manifest_digest: 'a'.repeat(64),
      terms_sha256: digest(WIDE),
      grantee_account_id: 'acct-2',
      decision: 'approve',
      device_id: 'dev-1',
      signed_at: body?.signed_at ?? '',
      nonce: body?.nonce ?? ''
    })
    expect(device.verifyWith(message, body?.owner_mandate_signature ?? '')).toBe(true)
  })

  it('signs pull only with the operations kept, as the server normalizes it', async () => {
    const client = fakeClient()
    const device = ed25519Device()
    const service = createNetworkNegotiationService(
      { resolveAuth: async () => AUTH, resolveMandateDevice: async () => device },
      client
    )
    await service.approve({
      resourceId: 'res-1',
      negotiationId: 'neg-1',
      ...PINS,
      presets: ['pull_only']
    })
    const body = client.approve.mock.calls[0]?.[3]
    expect(body?.override_terms).toEqual({ access_mode: 'pull' })
    const message = ucpMandateMessage({
      negotiation_id: 'neg-1',
      resource_id: 'res-1',
      manifest_digest: 'a'.repeat(64),
      terms_sha256: digest({ ...WIDE, access_mode: 'pull' }),
      grantee_account_id: 'acct-2',
      decision: 'approve',
      device_id: 'dev-1',
      signed_at: body?.signed_at ?? '',
      nonce: body?.nonce ?? ''
    })
    expect(device.verifyWith(message, body?.owner_mandate_signature ?? '')).toBe(true)
  })

  it('sends no read once it was called off, even while the session was still being renewed', async () => {
    const client = fakeClient()
    let renewed: (auth: SyncAuth) => void = () => {}
    const service = createNetworkNegotiationService(
      { resolveAuth: () => new Promise((resolve) => (renewed = resolve)) },
      client
    )
    const ref = { resourceId: 'res-1', negotiationId: 'neg-1' }
    const signOut = new AbortController()
    const read = service.get(ref, signOut.signal)
    signOut.abort()
    renewed({ ...AUTH, accessToken: 'session-of-the-next-account' })
    await expect(read).rejects.toBe(signOut.signal.reason)
    expect(client.get).not.toHaveBeenCalled()

    const going = new AbortController()
    const next = service.get(ref, going.signal)
    renewed(AUTH)
    await next
    expect(client.get).toHaveBeenCalledWith(AUTH, 'res-1', 'neg-1', going.signal)
  })

  it('declines only the pinned offer, and posts counters as counter-offers', async () => {
    const client = fakeClient()
    const service = createNetworkNegotiationService({ resolveAuth: async () => AUTH }, client)
    await service.decline({ resourceId: 'res-1', negotiationId: 'neg-1', ...PINS })
    expect(client.decide.mock.calls[0]?.[4]).toMatchObject({
      expected_version: 4,
      terms_sha256: digest(WIDE)
    })
    await expect(
      service.decline({ resourceId: 'res-1', negotiationId: 'neg-1', expectedVersion: 3 })
    ).rejects.toBeInstanceOf(NegotiationChangedError)
    await service.counter({
      resourceId: 'res-1',
      negotiationId: 'neg-1',
      terms: { accessMode: 'pull', quotaRequestsPerDay: 20 }
    })
    expect(client.counterOffer.mock.calls[0]?.[3]).toMatchObject({
      expected_version: 4,
      typed_terms: { artifact_version_id: WIDE.artifact_version_id, access_mode: 'pull' }
    })
    expect(client.decide).toHaveBeenCalledTimes(1)
  })
})
