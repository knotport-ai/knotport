import {
  GATEWAY_QUEUE_RETRY_REASON,
  GATEWAY_QUEUE_UNKNOWN_OUTCOME_REASON,
  type GatewayHeldEnvelope,
  type GatewayRouteAdvertisement
} from '../../../shared/gateway/gateway-network-v1'
import type { ConnectorDeliveryResult } from '../../../shared/connectors/connector-cloud-contract'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import type { GatewayPhoneRegistry } from './gateway-phone-grant'
import { gatewayAccountDeliveryEnabled, gatewayNetworkEnabled } from './gateway-switches'
import type { GatewayShadowRuntime } from './gateway-shadow-runtime'
import { startGatewayAccountRuntime, stopGatewayAccountRuntime } from './gateway-account-runtime'
import { startGatewayLinkRuntime, stopGatewayLinkRuntime } from './gateway-link-runtime'
import { REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES } from '../../../shared/remote-runtime/remote-runtime-memory-limits'

type PairingIdentity = {
  keypair: E2EEKeypair | null
  registry: GatewayPhoneRegistry | null
}
type HostRouting = {
  userDataPath: string
  standalone: boolean
  route: () => string | null
  /** This host's own listener on loopback, for phones arriving over the gateway link. */
  localEndpoint: () => string | null
  /** Where phones on one of this host's own networks dial it. */
  directEndpoints: () => string[] | undefined
}
const identities = new WeakMap<
  GatewayShadowRuntime,
  () => (PairingIdentity & HostRouting & { runtime: KnotportRuntimeService }) | null
>()
const routes = new WeakMap<GatewayShadowRuntime, GatewayRouteAdvertisement>()
const listeners = new WeakMap<GatewayShadowRuntime, () => void>()

export function registerGatewayQueueHost(
  runtime: KnotportRuntimeService,
  identity: () => PairingIdentity | null,
  routing: HostRouting
): void {
  identities.set(runtime, () => {
    const current = identity()
    return current ? { ...current, ...routing, runtime } : null
  })
}

export function readDirectEndpoints(runtime: KnotportRuntimeService): string[] | undefined {
  return identities.get(runtime)?.()?.directEndpoints()
}

export function readGatewayRoute(
  runtime: KnotportRuntimeService
): GatewayRouteAdvertisement | undefined {
  const route = routes.get(runtime)
  return gatewayNetworkEnabled() &&
    !gatewayAccountDeliveryEnabled() &&
    identities.get(runtime)?.()?.keypair?.publicKeyB64 === route?.encryptionKey
    ? route
    : undefined
}

export function onGatewayRouteChanged(runtime: KnotportRuntimeService, listener: () => void): void {
  listeners.set(runtime, listener)
}

export function clearGatewayRoute(runtime: GatewayShadowRuntime): void {
  routes.delete(runtime)
  const identity = identities.get(runtime)?.()
  if (identity) {
    stopGatewayAccountRuntime(identity.runtime)
    stopGatewayLinkRuntime(identity.runtime)
  }
  listeners.get(runtime)?.()
}

export async function refreshGatewayRoute(runtime: GatewayShadowRuntime): Promise<void> {
  const identity = identities.get(runtime)?.()
  if (!identity?.keypair || !identity.registry || !gatewayNetworkEnabled()) {
    return
  }
  const { gatewayNetworkFor } = await import('./gateway-network-binding')
  const host = gatewayNetworkFor(identity)
  const route = await host.advertisement()
  startGatewayLinkRuntime({
    runtime: identity.runtime,
    userDataPath: identity.userDataPath,
    standalone: identity.standalone,
    gatewayId: async () => (await host.advertisement()).gatewayId,
    localEndpoint: identity.localEndpoint,
    connectedPhones: () => host.connectedPhones(),
    maxPayload: REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES,
    changed: () => listeners.get(runtime)?.()
  })
  startGatewayAccountRuntime({
    ...identity,
    key: identity.keypair,
    host,
    serving: () => identities.get(runtime)?.()?.keypair === identity.keypair && host.serving(),
    changed: () => listeners.get(runtime)?.()
  })
  if (route && JSON.stringify(route) !== JSON.stringify(routes.get(runtime))) {
    routes.set(runtime, route)
    listeners.get(runtime)?.()
  }
}

export async function releaseQueuedGatewayCommand(
  runtime: KnotportRuntimeService,
  envelope: GatewayHeldEnvelope
): Promise<ConnectorDeliveryResult> {
  const identity = identities.get(runtime)?.()
  if (!gatewayNetworkEnabled() || !identity || gatewayAccountDeliveryEnabled()) {
    return { outcome: 'unsupported' }
  }
  const { gatewayNetworkFor } = await import('./gateway-network-binding')
  const { GatewayNetworkRefusal } = await import('./gateway-network-error')
  try {
    const receipt = await gatewayNetworkFor(identity).releaseHeld(envelope)
    switch (receipt.status) {
      case 'applied':
        return { outcome: 'accepted' }
      case 'expired':
        return { outcome: 'expired' }
      case 'outcomeUnknown':
        return { outcome: 'unknown', reason: GATEWAY_QUEUE_UNKNOWN_OUTCOME_REASON }
      case 'accepted':
      case 'cancelled':
      case 'conflict':
      case 'pending':
      case 'refused':
        return { outcome: 'refused', reason: `gateway_${receipt.status}` }
    }
  } catch (error) {
    if (error instanceof GatewayNetworkRefusal && error.code !== GATEWAY_QUEUE_RETRY_REASON) {
      return { outcome: 'refused', reason: error.code }
    }
    return { outcome: 'unknown', reason: GATEWAY_QUEUE_RETRY_REASON }
  }
}
