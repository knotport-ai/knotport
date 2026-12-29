// One JSON request to the Knotport Network routes, shared by the terms and grant clients. Errors
// keep the server's status and code, so a 403 (revoked, paused) or a 429 (quota) reaches the
// runtime as such; a 404 with no code means the server predates these routes.
import { parseServiceError, parseServiceErrorMessage } from '../../shared/conversations/people-wire'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'
import { UcpCloudRequestError } from './ucp-cloud-client'

export const NETWORK_ROUTES = '/v1/cloud/network'
export const REQUEST_TIMEOUT_MS = 15_000
export const enc = encodeURIComponent

/** The server answered 404 without an error code: it does not serve grants yet. */
export class NetworkTermsUnavailableError extends Error {
  readonly code = 'network_terms_unavailable'
  constructor() {
    super('This Knotport Network server does not support negotiated grants yet.')
    this.name = 'NetworkTermsUnavailableError'
  }
}

export type NetworkRequestOptions = {
  json?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
  /** Aborted when nobody wants the answer any more. */
  signal?: AbortSignal
}

export async function readJsonBody(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return response.json().catch(() => null)
}

/** Some deployments wrap the object (`{ grant: {...} }`); both shapes read the same. */
export function unwrapObject(body: unknown, key: string): unknown {
  if (body && typeof body === 'object' && key in body) {
    const inner: unknown = Reflect.get(body, key)
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return inner
    }
  }
  return body
}

export function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value))
    }
  }
  return search.size > 0 ? `?${search.toString()}` : ''
}

export function createNetworkRequest(fetchImpl: typeof globalThis.fetch) {
  return async function request(
    auth: UcpCloudCallAuth,
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    options: NetworkRequestOptions = {}
  ): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers }
    if (auth.accessToken) {
      headers.authorization = `Bearer ${auth.accessToken}`
    }
    let body: string | undefined
    if (options.json !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(options.json)
    }
    const timeout = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS)
    const response = await fetchImpl(`${auth.baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      // A redirect could carry a bearer to another origin.
      redirect: 'error',
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    })
    if (!response.ok) {
      const raw = await readJsonBody(response)
      const { code, retryAfterSeconds } = parseServiceError(raw)
      if (response.status === 404 && !code) {
        throw new NetworkTermsUnavailableError()
      }
      const retryHeader = Number(response.headers.get('retry-after'))
      throw new UcpCloudRequestError(
        response.status,
        code ?? undefined,
        retryAfterSeconds ?? (Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : null),
        parseServiceErrorMessage(raw)
      )
    }
    return response
  }
}

export type NetworkRequest = ReturnType<typeof createNetworkRequest>
