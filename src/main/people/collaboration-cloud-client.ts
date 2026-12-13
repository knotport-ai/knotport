import {
  type collaborationRoute,
  CollaborationConflictDetailsWire,
  type CollaborationError,
  type CollaborationResult
} from '../../shared/conversations/collaboration-wire'
import { parseChatServiceError } from '../../shared/conversations/chat-error-wire'
import { readFetchResponseJsonWithinLimit } from '../../shared/network/fetch-response-body'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-request-error'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import type { SyncAuth } from './people-sync-client'

const PREFIX = '/v1/cloud/collaboration'
const REQUEST_TIMEOUT_MS = 15_000

export function collaborationFailure(code: string, status: number): CollaborationResult<never> {
  return { ok: false, error: { code, status } }
}

function readDetails(value: unknown): CollaborationError['details'] {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return
  }
  const error = value.error
  if (typeof error !== 'object' || error === null || !('details' in error)) {
    return
  }
  const parsed = CollaborationConflictDetailsWire.safeParse(error.details)
  return parsed.success ? parsed.data : undefined
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return readFetchResponseJsonWithinLimit<unknown>(response)
}

export function collaborationCloudClient(fetchImpl: typeof globalThis.fetch) {
  return async (
    auth: SyncAuth,
    route: NonNullable<ReturnType<typeof collaborationRoute>>,
    values: Record<string, unknown>
  ): Promise<CollaborationResult<unknown>> => {
    if (route.path === null) {
      return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
    }
    const params = { ...values }
    const path = route.path.replace(/:([A-Za-z]+)/g, (_, field: string) => {
      const value = params[field]
      delete params[field]
      return encodeURIComponent(String(value))
    })
    const query = new URLSearchParams()
    if (route.method === 'GET') {
      for (const [name, value] of Object.entries(params)) {
        if (value !== undefined) {
          query.set(name, String(value))
        }
      }
    }
    const search = query.size > 0 ? `?${query}` : ''
    const response = await fetchImpl(`${auth.baseUrl}${PREFIX}${path}${search}`, {
      method: route.method,
      headers: { authorization: `Bearer ${auth.accessToken}`, 'content-type': 'application/json' },
      body: route.method === 'GET' ? undefined : JSON.stringify(params),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    const payload = await readJson(response)
    if (response.ok) {
      const parsed = route.output.safeParse(payload)
      return parsed.success
        ? { ok: true, value: parsed.data }
        : collaborationFailure('INVALID_RESPONSE', 502)
    }
    const { code } = parseChatServiceError(payload)
    if (response.status === 401 || code === 'account_deleted') {
      throw new KnotportCloudRequestError(response.status, code ?? undefined)
    }
    if ([404, 405, 501].includes(response.status) && !code) {
      return collaborationFailure('COLLABORATION_UNAVAILABLE', response.status)
    }
    return {
      ok: false,
      error: {
        code: code ?? 'COLLABORATION_REQUEST_FAILED',
        status: response.status,
        details: readDetails(payload)
      }
    }
  }
}
