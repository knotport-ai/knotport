import { describe, expect, it, vi } from 'vitest'
import { peopleSyncClient, type PeopleRequestError } from './people-sync-client'

const auth = { baseUrl: 'https://sync.example.test', accessToken: 'synthetic' }
const proof = {
  verificationId: 'challenge-1',
  verificationCode: '012345',
  currentPassword: 'fixture'
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })
}

describe('People device confirmation', () => {
  it('validates the challenge and preserves the current send and proof wire contract', async () => {
    const expiresAt = new Date(Date.now() + 600_000).toISOString()
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        json({ verificationId: proof.verificationId, expiresAt, retryAfterSeconds: 60 })
      )
      .mockResolvedValueOnce(
        json({ deviceId: 'fixture-device', authorizationState: 'confirmed', confirmedAt: null })
      )
    const client = peopleSyncClient(fetch)

    await expect(client.requestDeviceConfirmationCode(auth)).resolves.toEqual({
      status: 'accepted',
      verificationId: proof.verificationId,
      expiresAt: Date.parse(expiresAt),
      retryAfterSeconds: 60
    })
    await expect(client.confirmDeviceWithProof(auth, proof)).resolves.toEqual({
      status: 'confirmed'
    })
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${auth.baseUrl}/v1/cloud/account/security/devices/confirm/code`,
      expect.objectContaining({ method: 'POST', body: '{}' })
    )
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      `${auth.baseUrl}/v1/cloud/account/security/devices/confirm-with-proof`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify(proof) })
    )
  })

  it.each([
    {},
    { verificationId: '   ', expiresAt: '2099-01-01T00:00:00Z' },
    { verificationId: 'challenge-1', expiresAt: 'invalid' },
    { verificationId: 'challenge-1', expiresAt: '2000-01-01T00:00:00Z' }
  ])('rejects malformed or expired successful challenge responses %#', async (body) => {
    const client = peopleSyncClient(async () => json(body))
    await expect(client.requestDeviceConfirmationCode(auth)).resolves.toEqual({
      status: 'invalid-response'
    })
  })

  it('does not confirm from a 2xx without a confirmed device result', async () => {
    const client = peopleSyncClient(async () =>
      json({ deviceId: 'fixture-device', authorizationState: 'pending_review' })
    )
    await expect(client.confirmDeviceWithProof(auth, proof)).resolves.toEqual({
      status: 'invalid-response'
    })
  })

  it('preserves the strongest server Retry-After hint on a 429', async () => {
    const client = peopleSyncClient(async () =>
      json({ errorCode: 'rate_limited', retryAfterSeconds: 8 }, 429, { 'retry-after': '75' })
    )
    await expect(client.requestDeviceConfirmationCode(auth)).rejects.toMatchObject<
      Partial<PeopleRequestError>
    >({
      statusCode: 429,
      retryAfterSeconds: 75
    })
  })

  it('honors an HTTP-date Retry-After even without a JSON body', async () => {
    const now = new Date('2026-01-01T00:00:00Z')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now.getTime())
    try {
      const client = peopleSyncClient(
        async () =>
          new Response(null, {
            status: 429,
            headers: { 'retry-after': 'Thu, 01 Jan 2026 00:02:00 GMT' }
          })
      )
      await expect(client.confirmDeviceWithProof(auth, proof)).rejects.toMatchObject<
        Partial<PeopleRequestError>
      >({
        statusCode: 429,
        retryAfterSeconds: 120
      })
    } finally {
      clock.mockRestore()
    }
  })

  it.each([
    [409, 'verification_challenge_superseded', 'superseded'],
    [409, 'device_already_confirmed', 'already-confirmed'],
    [503, 'email_delivery_unavailable', 'email-unavailable'],
    [404, 'not_found', 'unavailable']
  ])('maps a code request %s %s to %s', async (status, code, outcome) => {
    const client = peopleSyncClient(async () => json({ errorCode: code }, status))
    await expect(client.requestDeviceConfirmationCode(auth)).resolves.toEqual({ status: outcome })
  })

  it.each([
    [400, 'invalid_verification_code', 'invalid-code'],
    [409, 'account_changed', 'account-changed']
  ])('maps a confirmation %s %s to %s', async (status, code, outcome) => {
    const client = peopleSyncClient(async () => json({ errorCode: code }, status))
    await expect(client.confirmDeviceWithProof(auth, proof)).resolves.toEqual({ status: outcome })
  })
})
