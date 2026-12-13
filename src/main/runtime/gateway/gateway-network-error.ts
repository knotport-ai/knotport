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
