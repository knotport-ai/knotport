export function gatewayNetworkEnabled(): boolean {
  return process.env.KNOTPORT_GATEWAY_SHADOW === '1'
}

export function gatewayAlertsEnabled(): boolean {
  return gatewayNetworkEnabled() && process.env.KNOTPORT_GATEWAY_ALERTS === '1'
}

export function gatewayAccountDeliveryEnabled(): boolean {
  return gatewayNetworkEnabled() && process.env.KNOTPORT_GATEWAY_ACCOUNT_DELIVERY === '1'
}

export function gatewayParallelEnabled(): boolean {
  return gatewayAccountDeliveryEnabled() && process.env.KNOTPORT_GATEWAY_PARALLEL === '1'
}
