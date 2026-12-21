import type { KnotportCloudAuthConfig } from '../../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { KnotportCloudRequestError } from '../../../knotport-profiles/cloud-auth/profile-cloud-client'
import {
  exchangeGatewayKeyAuthorization,
  exchangeRelayAuthorization,
  RelayHttpError,
  type RelayAuthorization
} from '../director/relay-http-client'
import type { RelayHostCloseReason } from '../../../../shared/remote-runtime/relay/relay-host-close-reason'
import { StaleRelayBrokerError } from './relay-session-broker-contract'
import type { RelaySessionBrokerOptions } from './relay-session-broker-contract'

// The auth config with the two endpoints relay token renewal uses moved to a director-provided
// authOrigin (AssignmentResponse.authOrigin, the front door the assignment routes through). Every
// other endpoint stays on the configured auth base.
export function relayAuthConfigAt(
  config: KnotportCloudAuthConfig,
  authOrigin: string
): KnotportCloudAuthConfig {
  return {
    ...config,
    refreshEndpoint: new URL('/v1/desktop/auth/refresh', `${authOrigin}/`).toString(),
    relayTokenEndpoint: new URL('/v1/desktop/auth/relay-token', `${authOrigin}/`).toString()
  }
}

// A 4xx is the auth server's answer about the credential, which another origin would repeat; only
// unanswered attempts (network error, timeout) and 5xx are worth another origin.
function isAuthAnswer(error: unknown): boolean {
  const statusCode =
    error instanceof KnotportCloudRequestError || error instanceof RelayHttpError
      ? error.statusCode
      : null
  return statusCode !== null && statusCode >= 400 && statusCode < 500
}

// Which origin the next renewal attempt uses. Without an authOrigin every attempt uses the
// configured endpoints, exactly as before authOrigin existed. With one, each failed attempt that
// got no auth answer flips to the other origin, so retries alternate between the two.
export class RelayRenewalOrigin {
  private viaAuthOrigin = false

  // undefined: the configured auth endpoints.
  next(authOrigin: string | undefined): string | undefined {
    return this.viaAuthOrigin && authOrigin ? authOrigin : undefined
  }

  succeeded(): void {
    this.viaAuthOrigin = false
  }

  failed(error: unknown, authOrigin: string | undefined): void {
    this.viaAuthOrigin = authOrigin !== undefined && !isAuthAnswer(error) && !this.viaAuthOrigin
  }
}

// One renewal attempt through `authOrigin` (or the configured endpoints): a fresh access token,
// then a relay token. 'refused': the account can no longer hold the relay.
export type RelayRenewal =
  | { kind: 'renewed'; authorization: RelayAuthorization }
  | { kind: 'refused'; hostCloseReason?: RelayHostCloseReason }

export function mintRelaySessionAuthorization(
  options: Pick<RelaySessionBrokerOptions, 'authConfig' | 'keypair' | 'fetch'>,
  credential: string,
  effectiveAuthOrigin?: string
): Promise<RelayAuthorization> {
  if (options.authConfig.relayGatewayMode === 'custom') {
    return exchangeGatewayKeyAuthorization({
      gatewayOrigin: options.authConfig.relayDirectorUrl,
      gatewayKey: credential,
      keypair: options.keypair,
      fetch: options.fetch
    })
  }
  const config = effectiveAuthOrigin
    ? relayAuthConfigAt(options.authConfig, effectiveAuthOrigin)
    : options.authConfig
  return exchangeRelayAuthorization({
    endpoint: config.relayTokenEndpoint,
    allowedOrigin: effectiveAuthOrigin ?? options.authConfig.apiBaseUrl,
    ...(options.authConfig.relayGatewayMode === 'knotport'
      ? { gatewayOrigin: options.authConfig.relayDirectorUrl }
      : {}),
    accessToken: credential,
    keypair: options.keypair,
    fetch: options.fetch
  })
}

export async function renewRelayAuthorization(
  options: Pick<
    RelaySessionBrokerOptions,
    'authConfig' | 'refreshAccessToken' | 'keypair' | 'fetch' | 'isCurrent'
  >,
  authOrigin: string | undefined
): Promise<RelayRenewal> {
  // Standalone gateway services (`knotport` or custom `kgk_`) never delegate auth renewal to `authOrigin`.
  const effectiveAuthOrigin = options.authConfig.relayGatewayMode ? undefined : authOrigin
  const refresh = await options.refreshAccessToken(effectiveAuthOrigin)
  if (refresh.accessToken === null) {
    return { kind: 'refused', hostCloseReason: refresh.hostCloseReason }
  }
  if (!options.isCurrent()) {
    throw new StaleRelayBrokerError()
  }
  const authorization = await mintRelaySessionAuthorization(
    options,
    refresh.accessToken,
    effectiveAuthOrigin
  )
  return { kind: 'renewed', authorization }
}

export function relayRenewalRetryDelayMs(
  expiresAt: number,
  now: number,
  random: () => number
): number | null {
  return now <= expiresAt + 60_000 ? 5_000 + Math.floor(random() * 10_001) : null
}
