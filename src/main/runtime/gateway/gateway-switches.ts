export function gatewayNetworkEnabled(): boolean {
  return process.env.KNOTPORT_GATEWAY_SHADOW === '1'
}

export function gatewayAlertsEnabled(): boolean {
  return gatewayNetworkEnabled() && process.env.KNOTPORT_GATEWAY_ALERTS === '1'
}
