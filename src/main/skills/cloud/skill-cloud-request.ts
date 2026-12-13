import { STATUS_CODES } from 'node:http'
import { resolveArtifactCloudApiUrl } from '../../artifacts/artifact-cloud-config'
import { startSpan } from '../../observability/tracer'
import { createSkillCloudDeadline } from './skill-cloud-deadline'
import { SKILL_CLOUD_UNCODED_ERROR, SkillCloudRequestError } from './skill-cloud-request-error'

function isErrorRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function skillCloudRequest<T>(input: {
  apiUrl?: string
  authToken?: string
  path: string
  method?: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT'
  body?: unknown
  signal?: AbortSignal
  idempotencyKey?: string
  fetcher?: typeof fetch
  timeoutMs?: number
}): Promise<T> {
  const apiUrl = resolveArtifactCloudApiUrl(input.apiUrl)
  const url = new URL(input.path, `${apiUrl}/`)
  if (url.origin !== apiUrl || !url.pathname.startsWith('/v1/')) {
    throw new Error('skill-cloud-request-path-invalid')
  }
  const deadline = createSkillCloudDeadline({
    signal: input.signal,
    timeoutMs: input.timeoutMs,
    timeoutMessage: 'skill-cloud-request-timeout'
  })
  try {
    const response = await (input.fetcher ?? fetch)(url, {
      method: input.method ?? 'GET',
      headers: {
        ...(input.authToken ? { authorization: `Bearer ${input.authToken}` } : {}),
        accept: 'application/json',
        ...(input.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(input.idempotencyKey ? { 'idempotency-key': input.idempotencyKey } : {})
      },
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
      signal: deadline.signal,
      redirect: 'error'
    })
    if (response.status === 204) {
      return undefined as T
    }
    const value: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const error = isErrorRecord(value) ? value : {}
      const nested = isErrorRecord(error.error) ? error.error : {}
      const code = error.code ?? error.errorCode ?? nested.code
      const message = error.message ?? nested.message
      const reasonCode = typeof code === 'string' ? code : SKILL_CLOUD_UNCODED_ERROR
      if (input.path === '/v1/skill-shares') {
        const span = startSpan('skill.list-owned-shares', {
          attributes: { 'http.route': '/v1/skill-shares', 'http.status_code': response.status }
        })
        span.fail(
          /^[a-z][a-z0-9_-]{0,63}$/i.test(reasonCode) ? reasonCode : SKILL_CLOUD_UNCODED_ERROR
        )
      }
      throw new SkillCloudRequestError(
        response.status,
        reasonCode,
        typeof message === 'string'
          ? message
          : response.statusText ||
              STATUS_CODES[response.status] ||
              'The skill Cloud request failed.'
      )
    }
    return value as T
  } finally {
    deadline.cleanup()
  }
}
