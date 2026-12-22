import type {
  GatewayServiceAccountFailureReason,
  GatewayServiceAccountResult
} from '../../../../shared/gateway/gateway-service-account'
import type { MobileRelayStatus } from '../../../../shared/remote-runtime/relay/mobile-relay-status'
import { useGatewayService, type GatewayService } from './use-gateway-service'
import {
  useGatewayServiceAccount,
  type GatewayServiceAccountView
} from './use-gateway-service-account'
import { useMobileRelayStatus } from './use-mobile-relay-status'

export type GatewayServiceHealthKind =
  | 'off'
  | 'blocked'
  | 'sign-in'
  | 'not-available'
  | 'offline'
  | 'device-unconfirmed'
  | 'forbidden'
  | 'key-rejected'
  | 'rate-limited'
  | 'unreachable'
  | 'suspended'
  | 'computer-limit'
  | 'connecting'
  | 'ready'
  | 'connected'
  | 'checking'

export type GatewayServiceHealth = {
  kind: GatewayServiceHealthKind
  /** The month's data is used up, so the service carries this account slowly. */
  slowed: boolean
}

const RELAY_KIND: Record<MobileRelayStatus, GatewayServiceHealthKind> = {
  registered: 'connected',
  connecting: 'connecting',
  draining: 'connecting',
  standby: 'ready',
  // The account just answered, so this is a dropped connection that is being restored.
  offline: 'connecting'
}

// A failed read of the plan says nothing against a connection that is up.
const PASSING_KINDS: readonly GatewayServiceHealthKind[] = [
  'offline',
  'rate-limited',
  'unreachable'
]

export function gatewayFailureKind(
  reason: GatewayServiceAccountFailureReason,
  official: boolean
): GatewayServiceHealthKind {
  switch (reason) {
    case 'signed-out':
      return 'sign-in'
    case 'gateway-unauthorized':
      // Only a self-hosted service has a key the person can correct.
      return official ? 'unreachable' : 'key-rejected'
    case 'off':
      return 'unreachable'
    case 'not-available':
    case 'offline':
    case 'device-unconfirmed':
    case 'forbidden':
    case 'rate-limited':
    case 'unreachable':
      return reason
  }
}

/** The one state shown for the gateway service: what stands in the way first, then the connection. */
export function gatewayServiceHealthKind(
  service: GatewayService,
  relay: MobileRelayStatus,
  result: GatewayServiceAccountResult | null
): GatewayServiceHealthKind {
  if (service.host === null) {
    return 'off'
  }
  if (service.blocked) {
    return 'blocked'
  }
  if (service.needsSignIn) {
    return 'sign-in'
  }
  if (result === null) {
    return relay === 'registered' ? 'connected' : 'checking'
  }
  if (!result.ok) {
    const kind = gatewayFailureKind(result.reason, service.official)
    return relay === 'registered' && PASSING_KINDS.includes(kind) ? 'connected' : kind
  }
  if (result.account.suspended) {
    return 'suspended'
  }
  return relay === 'offline' && result.account.computerLimitReached
    ? 'computer-limit'
    : RELAY_KIND[relay]
}

export type GatewayServiceHealthView = GatewayServiceHealth & {
  service: GatewayService
  account: GatewayServiceAccountView
}

export function useGatewayServiceHealth(): GatewayServiceHealthView {
  const service = useGatewayService()
  const { status } = useMobileRelayStatus()
  const account = useGatewayServiceAccount(service.usable)
  const { result } = account
  return {
    kind: gatewayServiceHealthKind(service, status, result),
    slowed:
      result?.ok === true &&
      (result.account.quotaState === 'over' || result.account.quotaState === 'abuse'),
    service,
    account
  }
}
