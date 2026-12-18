import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PeopleError } from './people'

const ErrorWire = lazyZodSchema(() =>
  z.object({
    errorCode: z.string().optional(),
    error: z
      .union([
        z.string(),
        z.object({
          code: z.string().optional(),
          message: z.string().optional()
        })
      ])
      .optional(),
    message: z.string().optional(),
    retryAfterSeconds: z.number().int().positive().optional()
  })
)

/** The service's error code, and the wait a rate limit names. */
export function parseServiceError(value: unknown): {
  code: string | null
  retryAfterSeconds: number | null
} {
  const parsed = ErrorWire.safeParse(value)
  if (!parsed.success) {
    return { code: null, retryAfterSeconds: null }
  }
  const nestedCode =
    typeof parsed.data.error === 'string' ? parsed.data.error : parsed.data.error?.code
  return {
    code: parsed.data.errorCode ?? nestedCode ?? null,
    retryAfterSeconds: parsed.data.retryAfterSeconds ?? null
  }
}

export function isDevicePendingReviewCode(code: string | null | undefined): boolean {
  return code?.trim().toUpperCase() === 'DEVICE_PENDING_REVIEW'
}

const REFUSALS = new Map<string, PeopleError>([
  ['self_contact', { kind: 'refused', reason: 'self' }],
  ['blocked_account', { kind: 'refused', reason: 'you-blocked' }],
  ['contact_request_unavailable', { kind: 'refused', reason: 'unavailable' }],
  ['system_contact', { kind: 'refused', reason: 'unavailable' }],
  ['invalid_account_id', { kind: 'not-found' }],
  ['account_missing', { kind: 'not-found' }],
  ['not_found', { kind: 'not-found' }],
  ['contact_not_found', { kind: 'not-found' }]
])

/** What a refused request means, for codes that mean the same on every route. */
export function peopleErrorOf(
  status: number,
  code: string | null,
  retryAfterSeconds: number | null
): PeopleError {
  if (status === 429 || code === 'rate_limited') {
    return { kind: 'rate-limited', retryAfterSeconds: retryAfterSeconds ?? 1 }
  }
  const refusal = code ? REFUSALS.get(code) : undefined
  return refusal ?? (status === 404 ? { kind: 'not-found' } : { kind: 'unreachable' })
}
