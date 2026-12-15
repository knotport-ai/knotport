import { GATEWAY_SCHEMA_VERSION } from '../../../shared/gateway/gateway-v1'

export class GatewayNetworkRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly data?: unknown
  ) {
    super(message)
  }
}

export const gatewayGrantRefusal = () =>
  new GatewayNetworkRefusal('gateway_forbidden', 'This phone has no current gateway grant.')

export function verifyGatewayVersion(params: unknown): void {
  if (
    !params ||
    typeof params !== 'object' ||
    !('schemaVersion' in params) ||
    params.schemaVersion !== GATEWAY_SCHEMA_VERSION
  ) {
    throw new GatewayNetworkRefusal(
      'gateway_version_unsupported',
      `This host supports gateway version ${GATEWAY_SCHEMA_VERSION}.`,
      { supportedVersion: GATEWAY_SCHEMA_VERSION }
    )
  }
}

export function gatewayLinkRefusalMessage(reason: string): string {
  switch (reason) {
    case 'expired':
      return 'That code has expired or was already used. Ask the cloud gateway for a new one.'
    case 'closed':
      return 'That gateway requires a link code.'
    case 'full':
      return 'That gateway is carrying as many computers as it can.'
    default:
      return 'The cloud gateway no longer recognizes this link. Link the two again.'
  }
}
