import type { MobileGatewayStatus } from './mobile-gateway-status'
import type { GatewayService } from './use-gateway-service'

/** Whether the list of gateways has anything in it; empty, its entry points go straight to adding one. */
export function hasAnyGateway(status: MobileGatewayStatus, service: GatewayService): boolean {
  return (
    service.host !== null ||
    status.link !== null ||
    status.publicUrl !== null ||
    status.former.length > 0
  )
}

export const gatewayDisplayAddress = (url: string): string => url.replace(/^wss:\/\//, '')
