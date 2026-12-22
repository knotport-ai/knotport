import type { GatewayServiceAvailability } from '../../../../shared/gateway/gateway-service-account'
import type { MobileRelayStatus } from '../../../../shared/remote-runtime/relay/mobile-relay-status'
import { useGatewayServiceAvailability } from './use-gateway-service-availability'
import {
  useGatewayServiceHealth,
  type GatewayServiceHealth,
  type GatewayServiceHealthView
} from './use-gateway-service-health'
import { useMobileRelayStatus } from './use-mobile-relay-status'

/** Whether phones can be carried by the gateway service: it is on, could be turned on, or neither. */
export type ManagedRoute = 'on' | 'available' | 'none'

export function managedRouteState(
  kind: GatewayServiceHealth['kind'],
  relay: MobileRelayStatus,
  availability: GatewayServiceAvailability | null
): ManagedRoute {
  if (kind === 'not-available') {
    return 'none'
  }
  if (kind !== 'off' || relay !== 'offline') {
    return 'on'
  }
  return availability === 'available' ? 'available' : 'none'
}

export function useManagedRoute(): {
  managedRoute: ManagedRoute
  health: GatewayServiceHealthView
} {
  const health = useGatewayServiceHealth()
  const { status } = useMobileRelayStatus()
  const availability = useGatewayServiceAvailability(health.service.host === null)
  return { managedRoute: managedRouteState(health.kind, status, availability), health }
}
