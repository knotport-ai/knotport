import { gatewayServiceOrigin } from '../../../shared/gateway/gateway-service-address'
import {
  cleanCloudServiceUrl as cleanUrl,
  cleanCloudServiceOrigin as cleanOrigin
} from '../../../shared/network/cloud-service-url'
import { KNOTPORT_CLOUD_SERVICE_ORIGIN } from '../../../shared/network/knotport-cloud-service-origin'
import { resolvePushGatewayOrigin } from '../../runtime/push/push-gateway-origin'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isDeviceManaged } from '../managed-policy/managed-policy-state'

export type KnotportCloudAuthConfig = {
  apiBaseUrl: string
  authorizeEndpoint: string
  sessionEndpoint: string
  refreshEndpoint: string
  capabilitiesEndpoint: string
  profileEndpoint: string
  orgEndpoint: string
  logoutEndpoint: string
  relayTokenEndpoint: string
  connectorTokenEndpoint: string
  relayDirectorUrl: string
  /** A relay gateway was named for this installation; it admits or refuses accounts itself. */
  relayGatewayConfigured?: boolean
  clientId: string
  scope: string
}

const DEFAULT_SCOPE = 'openid profile email offline_access'
// Only the separate local review target defines this constant. Never read it from runtime env.
declare const KNOTPORT_BUILD_IDENTITY: 'stable' | 'rc' | null
declare const KNOTPORT_LOCAL_REVIEW_ORIGIN: string | undefined

// null means this is not a local review build; false means its origin is unusable, so it stays
// unconfigured instead of reaching the release service.
function localReviewOrigin(): string | false | null {
  if (
    typeof KNOTPORT_BUILD_IDENTITY === 'string' ||
    typeof KNOTPORT_LOCAL_REVIEW_ORIGIN !== 'string'
  ) {
    return null
  }
  const url = cleanUrl(KNOTPORT_LOCAL_REVIEW_ORIGIN, true)
  if (!url) {
    return false
  }
  const parsed = new URL(url)
  return parsed.protocol === 'http:' &&
    parsed.hostname === '127.0.0.1' &&
    parsed.port &&
    parsed.origin === url
    ? url
    : false
}

const PRODUCTION_CLIENT_ID = 'knotport-desktop'
const PRODUCTION_RELAY_DIRECTOR_URL = 'https://relay.cloud.knotport.invalid'

// Packaged main omits NODE_ENV; use packaged status to gate development auth overrides.
// No installed environment (a bare Node import) reads as unpackaged, as Electron's absent `app` did.
export function isPackagedKnotportBuild(): boolean {
  return hasAppEnvironment() && getAppEnvironment().isPackaged()
}

function endpoint(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl}/`).toString()
}

export function getKnotportCloudAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedKnotportBuild(),
  managed: boolean = isDeviceManaged()
):
  | { configured: true; config: KnotportCloudAuthConfig }
  | { configured: false; setupMessage: string } {
  // Managed installations never use the local review server or environment overrides.
  const review = packaged && !managed ? localReviewOrigin() : null
  const effectiveEnv: NodeJS.ProcessEnv = (packaged && managed) || review !== null ? {} : env
  const allowLoopbackHttp = !packaged
  const cleanEndpointUrl = (value: string | undefined): string | null => {
    const url = cleanUrl(value, allowLoopbackHttp)
    if (!url) {
      return null
    }
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
    return host === 'invalid' || host.endsWith('.invalid') ? null : url
  }
  // A set but unusable override stays unconfigured rather than silently reaching the release service.
  const configuredApiBaseUrl = effectiveEnv.KNOTPORT_CLOUD_API_URL?.trim()
  const apiBaseUrl =
    review !== null
      ? review || null
      : configuredApiBaseUrl
        ? cleanEndpointUrl(configuredApiBaseUrl)
        : packaged
          ? KNOTPORT_CLOUD_SERVICE_ORIGIN
          : null
  const clientId =
    effectiveEnv.KNOTPORT_CLOUD_CLIENT_ID?.trim() || (packaged ? PRODUCTION_CLIENT_ID : undefined)
  if (!apiBaseUrl || !clientId) {
    return {
      configured: false,
      setupMessage: 'Knotport Cloud sign-in is not configured for this build.'
    }
  }

  const authBaseUrl = cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_AUTH_URL) ?? apiBaseUrl
  // No gateway is built in: a relay is used only when one is named here, and it issues its own relay tokens.
  const relayGatewayUrl = cleanOrigin(effectiveEnv.KNOTPORT_RELAY_URL, allowLoopbackHttp)
  return {
    configured: true,
    config: {
      apiBaseUrl,
      authorizeEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_AUTHORIZE_URL) ??
        endpoint(authBaseUrl, '/v1/desktop/auth/authorize'),
      sessionEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_SESSION_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/session'),
      refreshEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_REFRESH_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/refresh'),
      capabilitiesEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_CAPABILITIES_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/capabilities'),
      profileEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_PROFILE_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/profile'),
      orgEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_ORG_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/org'),
      logoutEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_LOGOUT_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/logout'),
      relayTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_RELAY_TOKEN_URL) ??
        endpoint(relayGatewayUrl ?? apiBaseUrl, '/v1/desktop/auth/relay-token'),
      connectorTokenEndpoint:
        cleanEndpointUrl(effectiveEnv.KNOTPORT_CLOUD_CONNECTOR_TOKEN_URL) ??
        endpoint(apiBaseUrl, '/v1/desktop/auth/connector-token'),
      relayDirectorUrl: relayGatewayUrl ?? PRODUCTION_RELAY_DIRECTOR_URL,
      relayGatewayConfigured: relayGatewayUrl !== null,
      clientId,
      scope: effectiveEnv.KNOTPORT_CLOUD_AUTH_SCOPE?.trim() || DEFAULT_SCOPE
    }
  }
}

/** Host-key authentication keeps phone push available without a signed-in account. */
export function getKnotportPushGatewayUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedKnotportBuild()
): string {
  return resolvePushGatewayOrigin(env, packaged)
}

export function allowsPlaintextKnotportCloudSession(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedKnotportBuild()
): boolean {
  return (
    env.KNOTPORT_CLOUD_ALLOW_PLAINTEXT_SESSION === '1' && env.NODE_ENV !== 'production' && !packaged
  )
}

export function isKnotportCloudDevAuthEnabled(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedKnotportBuild()
): boolean {
  return env.KNOTPORT_CLOUD_DEV_AUTH === '1' && env.NODE_ENV !== 'production' && !packaged
}

/** A gateway service the person named in settings: it issues its own relay tokens and replaces any relay from the environment. */
export function withRelayGatewayService(
  config: KnotportCloudAuthConfig,
  serviceUrl: string | null | undefined
): KnotportCloudAuthConfig {
  const origin = gatewayServiceOrigin(serviceUrl)
  return origin === null
    ? config
    : {
        ...config,
        relayTokenEndpoint: endpoint(origin, '/v1/desktop/auth/relay-token'),
        relayDirectorUrl: origin,
        relayGatewayConfigured: true
      }
}
