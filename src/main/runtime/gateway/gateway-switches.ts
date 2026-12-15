/**
 * The task projection and the paired-phone protocol run on every host, so a phone the owner granted
 * can reach its tasks without relaunching Knotport with a switch. KNOTPORT_GATEWAY_SHADOW=0 turns
 * them off. Alerts, account delivery and the parallel cloud gateway stay opt-in below.
 */
export function gatewayNetworkEnabled(): boolean {
  return process.env.KNOTPORT_GATEWAY_SHADOW !== '0'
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
