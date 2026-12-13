import type {
  ConnectorDelivery,
  ConnectorDeliveryResult
} from '../../shared/connectors/connector-cloud-contract'
import type { ConnectorMachine } from './connector-machine'
import type { DispatchedDelivery } from './connector-deliveries'
import { GATEWAY_QUEUE_RETRY_REASON } from '../../shared/gateway/gateway-network-v1'

export function dispatchHeldGatewayCommand(
  delivery: Extract<ConnectorDelivery, { kind: 'gateway_command' }>,
  accept: ConnectorMachine['gatewayCommand']
): DispatchedDelivery {
  // The host decides expiry against the signed payload and commits its final receipt.
  const done = Promise.resolve()
    .then(() => (accept ? accept(delivery.envelope) : { outcome: 'unsupported' as const }))
    .catch((): ConnectorDeliveryResult => ({
      outcome: 'unknown',
      reason: GATEWAY_QUEUE_RETRY_REASON
    }))
  return { deliveryId: delivery.deliveryId, received: false, done }
}
