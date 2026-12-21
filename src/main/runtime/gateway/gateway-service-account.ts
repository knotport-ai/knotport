import {
  getKnotportCloudAuthConfig,
  withRelayGatewayService
} from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-client'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import {
  isKnotportGatewayService,
  isValidGatewayOperatorKey,
  parseGatewayOrigin
} from '../../../shared/gateway/gateway-service-address'
import {
  parseGatewayServiceAccount,
  type GatewayServiceAccountFailureReason,
  type GatewayServiceAccountResult
} from '../../../shared/gateway/gateway-service-account'
import {
  exchangeRelayAuthorization,
  RelayHttpError
} from '../mobile-cloud-relay/director/relay-http-client'
import { loadOrCreateE2EEKeypair, type E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { readGatewayServiceKey } from './gateway-service-key-store'

const TIMEOUT_MS = 8_000

function isDeviceUnconfirmedCode(code: string | null | undefined): boolean {
  return typeof code === 'string' && /device_unconfirmed|unconfirmed_device/i.test(code)
}

function classifyGatewayResponseStatus(
  status: number,
  errorCode: string | null
): GatewayServiceAccountFailureReason {
  if (status === 401) {
    return 'gateway-unauthorized'
  }
  if (status === 403) {
    return isDeviceUnconfirmedCode(errorCode) ? 'device-unconfirmed' : 'forbidden'
  }
  if (status === 429) {
    return 'rate-limited'
  }
  return 'unreachable'
}

async function fetchGatewayAccountWithBearer(
  origin: string,
  bearerToken: string,
  fetchImpl: typeof fetch
): Promise<GatewayServiceAccountResult> {
  const response = await fetchImpl(new URL('/v1/account', origin), {
    headers: { authorization: `Bearer ${bearerToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const record = isRecord(payload) ? payload : null
    const code =
      typeof record?.code === 'string'
        ? record.code
        : typeof record?.error === 'string'
          ? record.error
          : null
    return { ok: false, reason: classifyGatewayResponseStatus(response.status, code) }
  }
  const account = parseGatewayServiceAccount(payload)
  return account ? { ok: true, account } : { ok: false, reason: 'unreachable' }
}

/**
 * Reads the account's plan and usage at the gateway service saved in settings:
 * - Managed Knotport Gateway (`'knotport'`) mints an audience-scoped `kgw2` relay token from
 *   Knotport Cloud (`apiBaseUrl`) and sends only that `relayToken` to `knotport-gateway`.
 * - Self-hosted custom gateways (`https://…`) authenticate solely with the user-configured
 *   operator gateway key (`kgk_…`), never forwarding `KnotportCloudSession.accessToken`.
 */
export async function readGatewayServiceAccount(
  serviceUrl: string | null | undefined,
  userDataPath: string,
  options: {
    fetchImpl?: typeof fetch
    keypair?: E2EEKeypair | null
    env?: NodeJS.ProcessEnv
  } = {}
): Promise<GatewayServiceAccountResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  if (isKnotportGatewayService(serviceUrl)) {
    const auth = getKnotportCloudAuthConfig(options.env)
    if (!auth.configured) {
      return { ok: false, reason: 'signed-out' }
    }
    const relayAuth = withRelayGatewayService(auth.config, serviceUrl, options.env)
    const keypair = options.keypair ?? loadOrCreateE2EEKeypair(userDataPath)
    let mintedTokenResult:
      | { ok: true; relayToken: string }
      | { ok: false; reason: GatewayServiceAccountFailureReason }
    try {
      const answer = await connectorAccountCloudCall(
        relayAuth,
        userDataPath
      )(async (accessToken, apiBaseUrl, session) => {
        try {
          const authorization = await exchangeRelayAuthorization({
            endpoint: relayAuth.relayTokenEndpoint,
            allowedOrigin: apiBaseUrl,
            gatewayOrigin: relayAuth.relayDirectorUrl,
            accessToken,
            keypair,
            fetch: fetchImpl,
            requestDeadlineMs: TIMEOUT_MS
          })
          if (session.capabilities.flags['relay.use'] !== true) {
            return { ok: false as const, reason: 'forbidden' as const }
          }
          return { ok: true as const, relayToken: authorization.relayToken }
        } catch (error) {
          if (error instanceof RelayHttpError) {
            // Throw 401 as KnotportCloudRequestError so connectorAccountCloudCall refreshes once.
            if (error.statusCode === 401) {
              throw new KnotportCloudRequestError(401, error.errorCode ?? undefined)
            }
            if (error.statusCode === 403) {
              return {
                ok: false as const,
                reason: isDeviceUnconfirmedCode(error.errorCode)
                  ? ('device-unconfirmed' as const)
                  : ('forbidden' as const)
              }
            }
            if (error.statusCode === 429) {
              return { ok: false as const, reason: 'rate-limited' as const }
            }
            return { ok: false as const, reason: 'unreachable' as const }
          }
          throw error
        }
      })
      if (answer.status !== 'ok') {
        return { ok: false, reason: 'signed-out' }
      }
      mintedTokenResult = answer.value
    } catch (error) {
      if (error instanceof KnotportCloudRequestError && error.statusCode === 401) {
        return { ok: false, reason: 'signed-out' }
      }
      return { ok: false, reason: 'unreachable' }
    }
    if (!mintedTokenResult.ok) {
      return mintedTokenResult
    }
    try {
      return await fetchGatewayAccountWithBearer(
        relayAuth.relayDirectorUrl,
        mintedTokenResult.relayToken,
        fetchImpl
      )
    } catch {
      return { ok: false, reason: 'unreachable' }
    }
  }

  const customOrigin = parseGatewayOrigin(serviceUrl)
  if (customOrigin === null) {
    return { ok: false, reason: 'off' }
  }
  const gatewayKey = readGatewayServiceKey(userDataPath, options.env)
  if (!isValidGatewayOperatorKey(gatewayKey)) {
    return { ok: false, reason: 'gateway-unauthorized' }
  }
  try {
    return await fetchGatewayAccountWithBearer(customOrigin, gatewayKey, fetchImpl)
  } catch {
    return { ok: false, reason: 'unreachable' }
  }
}
