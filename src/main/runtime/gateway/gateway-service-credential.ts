import {
  isKnotportGatewayService,
  isValidGatewayOperatorKey,
  parseGatewayOrigin
} from '../../../shared/gateway/gateway-service-address'
import type { GatewayServiceAccountFailureReason } from '../../../shared/gateway/gateway-service-account'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import {
  getKnotportCloudAuthConfig,
  withRelayGatewayService
} from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { KnotportCloudRequestError } from '../../knotport-profiles/cloud-auth/profile-cloud-client'
import {
  exchangeRelayAuthorization,
  RelayHttpError
} from '../mobile-cloud-relay/director/relay-http-client'
import { loadOrCreateE2EEKeypair, type E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { gatewayAvailabilityFromCloudKeys } from './gateway-service-availability'
import { readGatewayServiceKey } from './gateway-service-key-store'
import { isConnectionFailure } from './gateway-service-network-error'

export const GATEWAY_SERVICE_TIMEOUT_MS = 8_000
const SIGNER_UNCONFIGURED = 'RELAY_TOKEN_SIGNER_UNCONFIGURED'

export type GatewayServiceCallOptions = {
  fetchImpl?: typeof fetch
  keypair?: E2EEKeypair | null
  env?: NodeJS.ProcessEnv
}

export type GatewayServiceCredential =
  | { ok: true; origin: string; bearer: string; official: boolean }
  | { ok: false; reason: GatewayServiceAccountFailureReason }

export function isDeviceUnconfirmedCode(code: string | null | undefined): boolean {
  return typeof code === 'string' && /device_unconfirmed|unconfirmed_device/i.test(code)
}

function mintRefusal(error: RelayHttpError): GatewayServiceAccountFailureReason {
  if (error.statusCode === 404 || error.errorCode === SIGNER_UNCONFIGURED) {
    return 'not-available'
  }
  if (error.statusCode === 403) {
    return isDeviceUnconfirmedCode(error.errorCode) ? 'device-unconfirmed' : 'forbidden'
  }
  return error.statusCode === 429 ? 'rate-limited' : 'unreachable'
}

async function mintManagedCredential(
  serviceUrl: string | null | undefined,
  userDataPath: string,
  { fetchImpl = fetch, keypair, env }: GatewayServiceCallOptions
): Promise<GatewayServiceCredential> {
  const auth = getKnotportCloudAuthConfig(env)
  if (!auth.configured) {
    return { ok: false, reason: 'signed-out' }
  }
  const relayAuth = withRelayGatewayService(auth.config, serviceUrl, env)
  const hostKeypair = keypair ?? loadOrCreateE2EEKeypair(userDataPath)
  try {
    const answer = await connectorAccountCloudCall(
      relayAuth,
      userDataPath
    )(async (accessToken, apiBaseUrl, session): Promise<GatewayServiceCredential> => {
      const entitled = session.capabilities.flags['relay.use'] === true
      // The permission is also missing while the service itself has not opened.
      if (
        !entitled &&
        (await gatewayAvailabilityFromCloudKeys(apiBaseUrl, { fetchImpl })) === 'not-available'
      ) {
        return { ok: false, reason: 'not-available' }
      }
      try {
        const { relayToken } = await exchangeRelayAuthorization({
          endpoint: relayAuth.relayTokenEndpoint,
          allowedOrigin: apiBaseUrl,
          gatewayOrigin: relayAuth.relayDirectorUrl,
          accessToken,
          keypair: hostKeypair,
          fetch: fetchImpl,
          requestDeadlineMs: GATEWAY_SERVICE_TIMEOUT_MS
        })
        return entitled
          ? { ok: true, origin: relayAuth.relayDirectorUrl, bearer: relayToken, official: true }
          : { ok: false, reason: 'forbidden' }
      } catch (error) {
        if (!(error instanceof RelayHttpError)) {
          throw error
        }
        // Throw 401 as KnotportCloudRequestError so connectorAccountCloudCall refreshes once.
        if (error.statusCode === 401) {
          throw new KnotportCloudRequestError(401, error.errorCode ?? undefined)
        }
        return { ok: false, reason: mintRefusal(error) }
      }
    })
    return answer.status === 'ok' ? answer.value : { ok: false, reason: 'signed-out' }
  } catch (error) {
    if (error instanceof KnotportCloudRequestError && error.statusCode === 401) {
      return { ok: false, reason: 'signed-out' }
    }
    return { ok: false, reason: isConnectionFailure(error) ? 'offline' : 'unreachable' }
  }
}

/**
 * What this computer presents to the gateway service saved in settings:
 * - Managed Knotport Gateway (`'knotport'`) gets an audience-scoped `kgw2` relay token minted by
 *   Knotport Cloud (`apiBaseUrl`), never the account's own access token.
 * - Self-hosted custom gateways (`https://…`) get only the operator gateway key (`kgk_…`).
 */
export async function gatewayServiceCredential(
  serviceUrl: string | null | undefined,
  userDataPath: string,
  options: GatewayServiceCallOptions = {}
): Promise<GatewayServiceCredential> {
  if (isKnotportGatewayService(serviceUrl)) {
    return mintManagedCredential(serviceUrl, userDataPath, options)
  }
  const origin = parseGatewayOrigin(serviceUrl)
  if (origin === null) {
    return { ok: false, reason: 'off' }
  }
  const bearer = readGatewayServiceKey(userDataPath, options.env)
  return isValidGatewayOperatorKey(bearer)
    ? { ok: true, origin, bearer, official: false }
    : { ok: false, reason: 'gateway-unauthorized' }
}
