import { describe, expect, it, vi } from 'vitest'
import { buildUcpProfileRequest, fetchUcpProfileWith } from './ucp-profile-fetch'

const AUTH = { baseUrl: 'https://api.knotport.test', accessToken: 'account-secret' }

const PROFILE = {
  ucp: {
    version: '2026-08-25',
    services: {},
    capabilities: {},
    payment_handlers: {}
  },
  keys: []
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('buildUcpProfileRequest', () => {
  it('sends no account token or share token to an external origin', () => {
    const request = buildUcpProfileRequest(
      AUTH,
      'https://shop.example.org/.well-known/ucp',
      'share-secret'
    )
    expect(request.headers.authorization).toBeUndefined()
    expect(request.url).toBe('https://shop.example.org/.well-known/ucp')
    expect(request.url).not.toContain('share-secret')
  })

  it('treats a look-alike host as external', () => {
    const request = buildUcpProfileRequest(
      AUTH,
      'https://api.knotport.test.evil.example/.well-known/ucp'
    )
    expect(request.headers.authorization).toBeUndefined()
  })

  it('sends the account and share tokens to the Knotport API origin', () => {
    const request = buildUcpProfileRequest(
      AUTH,
      'https://api.knotport.test/r/res_1/.well-known/ucp',
      'share-secret'
    )
    expect(request.headers.authorization).toBe('Bearer account-secret')
    expect(new URL(request.url).searchParams.get('token')).toBe('share-secret')
  })

  it('maps the canonical knotport.com profile onto the configured API origin', () => {
    const request = buildUcpProfileRequest(AUTH, 'https://knotport.com/r/res_1/.well-known/ucp')
    expect(request.url).toBe('https://api.knotport.test/r/res_1/.well-known/ucp')
    expect(request.headers.authorization).toBe('Bearer account-secret')
  })

  it('reads anonymously when signed out', () => {
    const request = buildUcpProfileRequest(
      { baseUrl: AUTH.baseUrl },
      'https://api.knotport.test/.well-known/ucp'
    )
    expect(request.headers.authorization).toBeUndefined()
  })
})

describe('fetchUcpProfileWith', () => {
  it('refuses redirects and fetches an external profile without credentials', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse(PROFILE))
    await fetchUcpProfileWith(fetchImpl, {
      auth: AUTH,
      ucpProfileUrl: 'https://shop.example.org/.well-known/ucp',
      token: 'share-secret',
      timeoutMs: 1_000,
      toError: () => new Error('failed')
    })
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(url).toBe('https://shop.example.org/.well-known/ucp')
    expect(init?.redirect).toBe('error')
    expect(new Headers(init?.headers).get('authorization')).toBeNull()
  })

  it('maps a failed read through toError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({ error: { code: 'not_found' } }, 404)
    )
    await expect(
      fetchUcpProfileWith(fetchImpl, {
        auth: AUTH,
        ucpProfileUrl: 'https://api.knotport.test/.well-known/ucp',
        timeoutMs: 1_000,
        toError: (failure) => new Error(`status ${failure.status}`)
      })
    ).rejects.toThrow('status 404')
  })
})
