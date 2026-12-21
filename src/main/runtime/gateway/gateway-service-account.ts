import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { gatewayServiceOrigin } from '../../../shared/gateway/gateway-service-address'
import {
  parseGatewayServiceAccount,
  type GatewayServiceAccountResult
} from '../../../shared/gateway/gateway-service-account'

const TIMEOUT_MS = 8_000

/**
 * The signed-in account's plan and usage at the gateway service saved in settings. The sign-in is
 * sent only to that saved service, never to an address a window supplies.
 */
export async function readGatewayServiceAccount(
  serviceUrl: string | null | undefined,
  userDataPath: string,
  fetchImpl: typeof fetch = fetch
): Promise<GatewayServiceAccountResult> {
  const origin = gatewayServiceOrigin(serviceUrl)
  if (origin === null) {
    return { ok: false, reason: 'off' }
  }
  const auth = getKnotportCloudAuthConfig()
  if (!auth.configured) {
    return { ok: false, reason: 'signed-out' }
  }
  try {
    const answer = await connectorAccountCloudCall(
      auth.config,
      userDataPath
    )(async (accessToken) => {
      const response = await fetchImpl(new URL('/v1/account', origin), {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      return { status: response.status, body: response.ok ? await response.json() : null }
    })
    if (answer.status !== 'ok' || answer.value.status === 401) {
      return { ok: false, reason: 'signed-out' }
    }
    const account = parseGatewayServiceAccount(answer.value.body)
    return account ? { ok: true, account } : { ok: false, reason: 'unreachable' }
  } catch {
    return { ok: false, reason: 'unreachable' }
  }
}
