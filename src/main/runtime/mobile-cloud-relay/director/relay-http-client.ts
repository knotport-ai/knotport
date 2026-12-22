import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { cancelUnreadResponseBody } from '../../../lib/unread-response-body'
import { mainSessionFetch } from '../../../network/main-session-fetch'
import type { RelayRegion } from '../region-selection/relay-region-probe'
import {
  RelayRegionCorrectionResponseSchema,
  type RelayRegionCorrectionRequest
} from '../region-selection/relay-region-correction-protocol'
import {
  RelayAssignAbortedError,
  RelayAssignRateLimitedError,
  relayAssignRateKey,
  sharedRelayAssignRateGate,
  type RelayAssignRateGate
} from './relay-assign-rate-gate'
import {
  RELAY_HTTP_REQUEST_DEADLINE_MS,
  RelayHttpError,
  deriveRelayHostId,
  exchangeGatewayKeyAuthorization,
  exchangeRelayAuthorization,
  isAllowedRelayOrigin,
  readRelayErrorCode,
  relayIdentityFromToken,
  relayRetryAfterMs,
  type RelayAuthorization
} from './relay-token-exchange'

export {
  RelayHttpError,
  deriveRelayHostId,
  exchangeGatewayKeyAuthorization,
  exchangeRelayAuthorization,
  isAllowedRelayOrigin,
  relayIdentityFromToken,
  type RelayAuthorization
}

const AssignmentResponseSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(1),
      cellUrl: z.string().min(1).max(2048),
      assignmentEpoch: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      lease: z
        .string()
        .min(1)
        .max(8 * 1024),
      regionCorrection: RelayRegionCorrectionResponseSchema.optional().catch(undefined),
      // Validated per entry in relayAlternateCellUrls so a bad entry never rejects the assignment.
      alternateCellUrls: z.unknown().optional(),
      // Validated in relayAuthOrigin so a bad value never rejects the assignment.
      authOrigin: z.unknown().optional()
    })
    .strict()
)

// Mirror relay-contract RELAY_HOST_CAPABILITY_ORIGIN_ALTERNATES and
// RELAY_HOST_CAPABILITY_FRONT_DOOR_AUTH. A header, not a body key, so an older director ignores it;
// a director sends alternateCellUrls / authOrigin only when it sees the matching capability.
export const RELAY_ASSIGN_CAPABILITY_HEADERS = {
  'x-knotport-host-capabilities': 'origin-alternates-v1, front-door-auth-v1'
} as const

// Mirror relay-contract AssignmentResponse.alternateCellUrls: at most two origins.
const RELAY_MAX_ALTERNATE_CELL_URLS = 2

export type RelayAssignment = Omit<
  z.infer<typeof AssignmentResponseSchema>,
  'alternateCellUrls' | 'authOrigin'
> & {
  // Other origins reaching the same host session as cellUrl, in preference order; never cellUrl.
  // RelayControlOrigin resumes the control on these when the cellUrl path stalls (desktop only).
  alternateCellUrls?: string[]
  // A second origin for relay token renewal (the front door this assignment routes through), which
  // serves /v1/desktop/auth/refresh and /v1/desktop/auth/relay-token. Only ever cellUrl or one of
  // alternateCellUrls, so credentials go nowhere the relay JWT does not already go.
  authOrigin?: string
}

// Distinguish local pacing from director 429s so one refusal does not look like many.
export class RelayAssignLocallyPacedError extends RelayHttpError {
  constructor(retryAfterMs: number) {
    super('assignment', 429, retryAfterMs)
    this.message = 'relay_assignment_locally_paced_429'
  }
}

export function shouldRetryRelayConnectionError(error: unknown): boolean {
  if (error instanceof RelayAssignAbortedError) {
    return false
  }
  if (!(error instanceof RelayHttpError)) {
    return true
  }
  return (
    error.statusCode >= 500 ||
    error.statusCode === 408 ||
    error.statusCode === 425 ||
    error.statusCode === 429
  )
}

function isCanonicalHttpsOrigin(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value
  } catch {
    return false
  }
}

// Drop entries that are invalid, duplicate, or equal to cellUrl instead of failing the answer.
function relayAlternateCellUrls(value: unknown, cellUrl: string): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const kept: string[] = []
  for (const entry of value.slice(0, RELAY_MAX_ALTERNATE_CELL_URLS)) {
    if (
      typeof entry === 'string' &&
      entry.length <= 2048 &&
      entry !== cellUrl &&
      !kept.includes(entry) &&
      isCanonicalHttpsOrigin(entry)
    ) {
      kept.push(entry)
    }
  }
  return kept.length > 0 ? kept : undefined
}

// Keep authOrigin only when it is a canonical https origin this assignment already connects to.
function relayAuthOrigin(
  value: unknown,
  cellUrl: string,
  alternateCellUrls: string[] | undefined
): string | undefined {
  if (typeof value !== 'string' || !isCanonicalHttpsOrigin(value)) {
    return undefined
  }
  return value === cellUrl || alternateCellUrls?.includes(value) ? value : undefined
}

type RelayAssignmentRequest = {
  directorUrl: string
  relayToken: string
  relayHostId: string
  reconnect?: boolean
  preferredRegion?: RelayRegion
  regionCorrection?: RelayRegionCorrectionRequest
  fetch?: typeof globalThis.fetch
  requestDeadlineMs?: number
  isCurrent?: () => boolean
  assignRateGate?: RelayAssignRateGate
}

export async function requestRelayAssignment(
  input: RelayAssignmentRequest
): Promise<RelayAssignment> {
  if (!isAllowedRelayOrigin(input.directorUrl)) {
    throw new RelayHttpError('assignment', 400)
  }
  const gate = input.assignRateGate ?? sharedRelayAssignRateGate
  const rateKey = relayAssignRateKey(input.directorUrl, input.relayHostId)
  try {
    await gate.reserve(rateKey, input.isCurrent)
  } catch (error) {
    if (error instanceof RelayAssignRateLimitedError) {
      // Expose over-budget Retry-After as paced 429 so schedulers retry without parking pairing IPC.
      throw new RelayAssignLocallyPacedError(error.retryAfterMs)
    }
    throw error
  }
  return await sendRelayAssignment(input, gate, rateKey)
}

// Compatibility field retries are one logical attempt/slot; rebooking would add 5s per fallback.
async function sendRelayAssignment(
  input: RelayAssignmentRequest,
  gate: RelayAssignRateGate,
  rateKey: string
): Promise<RelayAssignment> {
  // Superseded callers cannot assign after booking or between compatibility retries.
  if (input.isCurrent && !input.isCurrent()) {
    throw new RelayAssignAbortedError()
  }
  const response = await (input.fetch ?? mainSessionFetch)(`${input.directorUrl}/v1/assign`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.relayToken}`,
      'content-type': 'application/json',
      ...RELAY_ASSIGN_CAPABILITY_HEADERS
    },
    signal: AbortSignal.timeout(input.requestDeadlineMs ?? RELAY_HTTP_REQUEST_DEADLINE_MS),
    body: JSON.stringify({
      v: 1,
      relayHostId: input.relayHostId,
      ...(input.regionCorrection ? { regionCorrection: input.regionCorrection } : {}),
      ...(input.preferredRegion ? { preferredRegion: input.preferredRegion } : {}),
      ...(input.reconnect ? { reconnect: true } : {})
    })
  })
  if (!response.ok) {
    const retryAfterMs = relayRetryAfterMs(response.headers.get('retry-after'))
    if (retryAfterMs !== null) {
      gate.noteRetryAfter(rateKey, retryAfterMs)
    }
    const errorCode = response.status === 403 ? await readRelayErrorCode(response) : null
    if (response.status !== 403) {
      await cancelUnreadResponseBody(response)
    }
    if (input.regionCorrection && response.status === 400) {
      return await sendRelayAssignment({ ...input, regionCorrection: undefined }, gate, rateKey)
    }
    if (input.preferredRegion && response.status === 400) {
      return await sendRelayAssignment({ ...input, preferredRegion: undefined }, gate, rateKey)
    }
    if (input.reconnect && response.status === 400) {
      return await sendRelayAssignment({ ...input, reconnect: false }, gate, rateKey)
    }
    throw new RelayHttpError('assignment', response.status, retryAfterMs, errorCode)
  }
  const parsed = AssignmentResponseSchema.safeParse(await response.json())
  if (!parsed.success || !isAllowedRelayOrigin(parsed.data.cellUrl)) {
    throw new RelayHttpError('assignment', 502)
  }
  const {
    alternateCellUrls: rawAlternateCellUrls,
    authOrigin: rawAuthOrigin,
    ...assignment
  } = parsed.data
  const alternateCellUrls = relayAlternateCellUrls(rawAlternateCellUrls, assignment.cellUrl)
  const authOrigin = relayAuthOrigin(rawAuthOrigin, assignment.cellUrl, alternateCellUrls)
  return {
    ...assignment,
    ...(alternateCellUrls ? { alternateCellUrls } : {}),
    ...(authOrigin ? { authOrigin } : {})
  }
}
