// Reads a resource's UCP profile (`/.well-known/ucp`). The account's access token and any unlisted
// share token go only to the configured Knotport API origin; any other origin is read anonymously.
import { parseServiceError, parseServiceErrorMessage } from '../../shared/conversations/people-wire'
import { UcpProfileWire, type UcpProfile } from '../../shared/ucp/ucp-wire'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'

const PUBLIC_CANONICAL_ORIGIN = 'https://knotport.com'

export type UcpProfileTarget = {
  url: URL
  /** True only when `url` is on the configured Knotport API origin. */
  knotportOrigin: boolean
}

/** Maps canonical `https://knotport.com` profile URLs onto the configured API origin (local and dev
 *  hosts), and says whether the result is that origin, the only one trusted with credentials. */
export function resolveUcpProfileTarget(ucpProfileUrl: string, baseUrl: string): UcpProfileTarget {
  const url = new URL(ucpProfileUrl)
  const apiOrigin = new URL(baseUrl).origin
  if (url.origin === PUBLIC_CANONICAL_ORIGIN && apiOrigin !== PUBLIC_CANONICAL_ORIGIN) {
    const rewritten = new URL(`${url.pathname}${url.search}`, apiOrigin)
    return { url: rewritten, knotportOrigin: true }
  }
  return { url, knotportOrigin: url.origin === apiOrigin }
}

/** Request headers and URL for a profile read; credentials are attached on the Knotport origin only. */
export function buildUcpProfileRequest(
  auth: UcpCloudCallAuth,
  ucpProfileUrl: string,
  token?: string
): { url: string; headers: Record<string, string> } {
  const target = resolveUcpProfileTarget(ucpProfileUrl, auth.baseUrl)
  const headers: Record<string, string> = { accept: 'application/json' }
  if (target.knotportOrigin) {
    if (token && !target.url.searchParams.has('token')) {
      target.url.searchParams.set('token', token)
    }
    if (auth.accessToken) {
      headers.authorization = `Bearer ${auth.accessToken}`
    }
  }
  return { url: target.url.toString(), headers }
}

export type UcpProfileHttpError = {
  status: number
  code: string | undefined
  retryAfterSeconds: number | null
  message: string | null
}

export async function fetchUcpProfileWith(
  fetchImpl: typeof globalThis.fetch,
  args: {
    auth: UcpCloudCallAuth
    ucpProfileUrl: string
    token?: string
    timeoutMs: number
    toError: (failure: UcpProfileHttpError) => Error
  }
): Promise<UcpProfile> {
  const request = buildUcpProfileRequest(args.auth, args.ucpProfileUrl, args.token)
  const response = await fetchImpl(request.url, {
    method: 'GET',
    headers: request.headers,
    redirect: 'error',
    signal: AbortSignal.timeout(args.timeoutMs)
  })
  const isJson = response.headers.get('content-type')?.toLowerCase().includes('application/json')
  if (!isJson) {
    await cancelUnreadResponseBody(response)
  }
  const body: unknown = isJson ? await response.json().catch(() => null) : null
  if (!response.ok) {
    const { code, retryAfterSeconds } = parseServiceError(body)
    const header = Number(response.headers.get('retry-after'))
    throw args.toError({
      status: response.status,
      code: code ?? undefined,
      retryAfterSeconds:
        retryAfterSeconds ?? (Number.isInteger(header) && header > 0 ? header : null),
      message: parseServiceErrorMessage(body)
    })
  }
  return UcpProfileWire.parse(body)
}
