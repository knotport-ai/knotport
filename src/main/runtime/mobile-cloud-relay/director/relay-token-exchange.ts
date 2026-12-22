import { createHash } from 'node:crypto'
import { z } from 'zod'
import { isRecord } from '../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { isValidGatewayOperatorKey } from '../../../../shared/gateway/gateway-service-address'
import { parseRetryAfterHeaderMs } from '../../../../shared/network/retry-after-header'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { cancelUnreadResponseBody } from '../../../lib/unread-response-body'
import { mainSessionFetch } from '../../../network/main-session-fetch'
import type { E2EEKeypair } from '../../rpc/server/pairing/e2ee-keypair'
import type { RelayIdentity } from '../session-lifecycle/relay-session-broker-contract'

export const RELAY_HTTP_REQUEST_DEADLINE_MS = 15_000
export const RELAY_RETRY_AFTER_MAX_MS = 5 * 60_000

const RelayTokenExpiresAtSchema = z.union([
  z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  z
    .string()
    .min(1)
    .max(128)
    .transform((value, ctx) => {
      const parsed = Date.parse(value)
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > Number.MAX_SAFE_INTEGER) {
        ctx.addIssue({ code: 'custom', message: 'Invalid RFC3339 expiresAt timestamp' })
        return z.NEVER
      }
      return Math.trunc(parsed)
    })
])

const RelayTokenResponseSchema = lazyZodSchema(() =>
  z
    .object({
      relayToken: z
        .string()
        .min(1)
        .max(8 * 1024),
      expiresAt: RelayTokenExpiresAtSchema,
      directorUrl: z.string().min(1).max(2048).optional()
    })
    .strict()
)

export type RelayAuthorization = {
  relayToken: string
  expiresAt: number
  directorUrl?: string
}

export class RelayHttpError extends Error {
  constructor(
    readonly operation: 'token-exchange' | 'assignment',
    readonly statusCode: number,
    readonly retryAfterMs: number | null = null,
    readonly errorCode: string | null = null
  ) {
    super(`relay_${operation}_failed_${statusCode}`)
  }
}

export function relayRetryAfterMs(value: string | null): number | null {
  return parseRetryAfterHeaderMs(value, RELAY_RETRY_AFTER_MAX_MS)
}

export function deriveRelayHostId(publicKey: Uint8Array): string {
  return createHash('sha256').update(publicKey).digest('base64url').slice(0, 16)
}

export function isAllowedRelayOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase().replace(/\.$/, '')
    if (host === 'invalid' || host.endsWith('.invalid')) {
      return false
    }
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
    return (
      url.origin === value && (url.protocol === 'https:' || (url.protocol === 'http:' && loopback))
    )
  } catch {
    return false
  }
}

/**
 * Extracts the host-challenge transcript identity (`sub`, `pid`/`profileId`, `org`) embedded inside
 * a `kgw1.<payload>.<mac>` or `kgw2.<kid>.<payload>.<sig>` relay token.
 */
export function relayIdentityFromToken(relayToken: string): RelayIdentity | null {
  const parts = relayToken.split('.')
  const payloadB64 =
    parts.length === 3 && parts[0] === 'kgw1'
      ? parts[1]
      : parts.length === 4 && parts[0] === 'kgw2'
        ? parts[2]
        : null
  if (!payloadB64) {
    return null
  }
  try {
    const raw: unknown = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
    if (!isRecord(raw) || typeof raw.sub !== 'string') {
      return null
    }
    const profileId =
      typeof raw.profileId === 'string'
        ? raw.profileId
        : typeof raw.pid === 'string'
          ? raw.pid
          : raw.sub
    const organizationId = typeof raw.org === 'string' ? raw.org : ''
    return { userId: raw.sub, profileId, organizationId }
  } catch {
    return null
  }
}

export async function readRelayErrorCode(response: Response): Promise<string | null> {
  try {
    const raw: unknown = await response.json()
    if (!isRecord(raw)) {
      return null
    }
    const code =
      typeof raw.code === 'string' ? raw.code : typeof raw.error === 'string' ? raw.error : null
    return code ? code.slice(0, 80) : null
  } catch {
    await cancelUnreadResponseBody(response)
    return null
  }
}

async function postRelayTokenRequest(input: {
  endpoint: string
  bearerCredential: string
  body: Record<string, unknown>
  fetch?: typeof globalThis.fetch
  requestDeadlineMs?: number
}): Promise<RelayAuthorization> {
  const response = await (input.fetch ?? mainSessionFetch)(input.endpoint, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.bearerCredential}`,
      'content-type': 'application/json'
    },
    signal: AbortSignal.timeout(input.requestDeadlineMs ?? RELAY_HTTP_REQUEST_DEADLINE_MS),
    body: JSON.stringify(input.body)
  })
  if (!response.ok) {
    const retryAfterMs = relayRetryAfterMs(response.headers.get('retry-after'))
    const errorCode = await readRelayErrorCode(response)
    throw new RelayHttpError('token-exchange', response.status, retryAfterMs, errorCode)
  }
  const parsed = RelayTokenResponseSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new RelayHttpError('token-exchange', 502)
  }
  return parsed.data
}

/**
 * Mints an audience-scoped relay token (`kgw2`) from Knotport Cloud (`apiBaseUrl`).
 * When `allowedOrigin` is supplied, refuses to send `accessToken` to any other origin.
 */
export async function exchangeRelayAuthorization(input: {
  endpoint: string
  accessToken: string
  keypair: E2EEKeypair
  allowedOrigin?: string
  gatewayOrigin?: string
  fetch?: typeof globalThis.fetch
  requestDeadlineMs?: number
}): Promise<RelayAuthorization> {
  if (
    input.allowedOrigin !== undefined &&
    new URL(input.endpoint).origin !== new URL(input.allowedOrigin).origin
  ) {
    throw new Error('relay_token_endpoint_origin_mismatch')
  }
  const relayHostId = deriveRelayHostId(input.keypair.publicKey)
  const gatewayOrigin =
    input.gatewayOrigin && isAllowedRelayOrigin(input.gatewayOrigin)
      ? input.gatewayOrigin
      : undefined
  return await postRelayTokenRequest({
    endpoint: input.endpoint,
    bearerCredential: input.accessToken,
    body: {
      relayHostId,
      hostPublicKeyB64: input.keypair.publicKeyB64,
      ...(gatewayOrigin ? { gatewayOrigin } : {})
    },
    fetch: input.fetch,
    requestDeadlineMs: input.requestDeadlineMs
  })
}

/**
 * Mints a short-lived `kgw1` relay token directly from a self-hosted gateway using an operator
 * gateway key (`kgk_…`). Refuses any non-`kgk_` credential so a Knotport Cloud token can never leak.
 */
export async function exchangeGatewayKeyAuthorization(input: {
  gatewayOrigin: string
  gatewayKey: string
  keypair: E2EEKeypair
  fetch?: typeof globalThis.fetch
  requestDeadlineMs?: number
}): Promise<RelayAuthorization> {
  if (!isValidGatewayOperatorKey(input.gatewayKey)) {
    throw new RelayHttpError('token-exchange', 401, null, 'invalid_gateway_key')
  }
  if (!isAllowedRelayOrigin(input.gatewayOrigin)) {
    throw new RelayHttpError('token-exchange', 400)
  }
  const relayHostId = deriveRelayHostId(input.keypair.publicKey)
  const endpoint = new URL('/v1/desktop/auth/relay-token', `${input.gatewayOrigin}/`).toString()
  return await postRelayTokenRequest({
    endpoint,
    bearerCredential: input.gatewayKey.trim(),
    body: {
      relayHostId,
      hostPublicKeyB64: input.keypair.publicKeyB64
    },
    fetch: input.fetch,
    requestDeadlineMs: input.requestDeadlineMs
  })
}
