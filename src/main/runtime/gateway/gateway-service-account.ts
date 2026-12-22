import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import {
  parseGatewayAllowanceAnswer,
  parseGatewayServiceAccount,
  type GatewayAllowanceRequestFailureReason,
  type GatewayAllowanceRequestResult,
  type GatewayServiceAccountFailureReason,
  type GatewayServiceAccountResult
} from '../../../shared/gateway/gateway-service-account'
import {
  GATEWAY_SERVICE_TIMEOUT_MS,
  gatewayServiceCredential,
  isDeviceUnconfirmedCode,
  type GatewayServiceCallOptions
} from './gateway-service-credential'
import { isNameNotFound } from './gateway-service-network-error'

const ALLOWANCE_REFUSALS: Record<string, GatewayAllowanceRequestFailureReason> = {
  requests_closed: 'requests-closed',
  account_suspended: 'account-suspended',
  // Shares its 429 with ordinary rate limiting; only the code tells them apart.
  request_cooldown: 'cooldown'
}

type GatewayAnswer =
  | { ok: true; payload: unknown }
  | { ok: false; reason: GatewayServiceAccountFailureReason; code: string | null }

function refusalReason(status: number, code: string | null): GatewayServiceAccountFailureReason {
  if (status === 401) {
    return 'gateway-unauthorized'
  }
  if (status === 403) {
    return isDeviceUnconfirmedCode(code) ? 'device-unconfirmed' : 'forbidden'
  }
  return status === 429 ? 'rate-limited' : 'unreachable'
}

function refusalCode(payload: unknown): string | null {
  if (!isRecord(payload)) {
    return null
  }
  return typeof payload.code === 'string'
    ? payload.code
    : typeof payload.error === 'string'
      ? payload.error
      : null
}

/** One call to the saved gateway service, with its answer or why there is none. */
async function callGatewayService(
  method: 'GET' | 'POST',
  path: string,
  serviceUrl: string | null | undefined,
  userDataPath: string,
  options: GatewayServiceCallOptions
): Promise<GatewayAnswer> {
  const credential = await gatewayServiceCredential(serviceUrl, userDataPath, options)
  if (!credential.ok) {
    return { ok: false, reason: credential.reason, code: null }
  }
  try {
    const response = await (options.fetchImpl ?? fetch)(new URL(path, credential.origin), {
      method,
      headers: { authorization: `Bearer ${credential.bearer}` },
      signal: AbortSignal.timeout(GATEWAY_SERVICE_TIMEOUT_MS)
    })
    const payload: unknown = await response.json().catch(() => null)
    if (response.ok) {
      return { ok: true, payload }
    }
    const code = refusalCode(payload)
    return { ok: false, reason: refusalReason(response.status, code), code }
  } catch (error) {
    // Knotport Cloud just answered, so a missing name means the managed gateway is not up yet.
    const notOpened = credential.official && isNameNotFound(error)
    return { ok: false, reason: notOpened ? 'not-available' : 'unreachable', code: null }
  }
}

/** Reads the account's plan and usage at the gateway service saved in settings. */
export async function readGatewayServiceAccount(
  serviceUrl: string | null | undefined,
  userDataPath: string,
  options: GatewayServiceCallOptions = {}
): Promise<GatewayServiceAccountResult> {
  const answer = await callGatewayService('GET', '/v1/account', serviceUrl, userDataPath, options)
  if (!answer.ok) {
    return { ok: false, reason: answer.reason }
  }
  const account = parseGatewayServiceAccount(answer.payload)
  return account ? { ok: true, account } : { ok: false, reason: 'unreachable' }
}

/** Asks the saved gateway service for a larger allowance; asking twice returns the same request. */
export async function requestGatewayAllowance(
  serviceUrl: string | null | undefined,
  userDataPath: string,
  options: GatewayServiceCallOptions = {}
): Promise<GatewayAllowanceRequestResult> {
  const answer = await callGatewayService(
    'POST',
    '/v1/account/request-more',
    serviceUrl,
    userDataPath,
    options
  )
  if (!answer.ok) {
    return { ok: false, reason: ALLOWANCE_REFUSALS[answer.code ?? ''] ?? answer.reason }
  }
  const allowance = parseGatewayAllowanceAnswer(answer.payload)
  return allowance ? { ok: true, ...allowance } : { ok: false, reason: 'unreachable' }
}
