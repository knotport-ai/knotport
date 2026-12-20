import {
  GATEWAY_QUEUE_RETRY_REASON,
  GATEWAY_QUEUE_UNKNOWN_OUTCOME_REASON,
  type GatewayHeldEnvelope,
  type GatewayRouteAdvertisement
} from '../../../shared/gateway/gateway-network-v1'
import type { ConnectorDeliveryResult } from '../../../shared/connectors/connector-cloud-contract'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import {
  gatewayOwnerPrincipal,
  grantedGatewayPhone,
  type GatewayPhoneRegistry
} from './gateway-phone-grant'
import { gatewayAccountDeliveryEnabled, gatewayNetworkEnabled } from './gateway-switches'
import type { GatewayShadowRuntime } from './gateway-shadow-runtime'
import {
  gatewayAccountRuntime,
  startGatewayAccountRuntime,
  stopGatewayAccountRuntime
} from './gateway-account-runtime'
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
const disposers = new WeakMap<GatewayShadowRuntime, () => void>()
const routes = new WeakMap<GatewayShadowRuntime, GatewayRouteAdvertisement>()
const advertised = new WeakSet<GatewayShadowRuntime>()
const listeners = new WeakMap<GatewayShadowRuntime, () => void>()

export function registerGatewayQueueHost(
  runtime: KnotportRuntimeService,
  identity: () => PairingIdentity | null,
  routing: HostRouting
): void {
  disposers.set(runtime, () => {
    stopGatewayAccountRuntime(runtime)
    stopGatewayLinkRuntime(runtime)
  })
  identities.set(runtime, () => {
    const current = identity()
    return current ? { ...current, ...routing, runtime } : null
  })
}

export function gatewayAlertAudience(runtime: GatewayShadowRuntime): string | null {
  const host = identities.get(runtime)?.()?.runtime
  if (!host) {
    return null
  }
  const account =
    gatewayAccountRuntime(host)?.account() ?? host.getConnectorCloud()?.signedInAccount() ?? null
  const route = routes.get(runtime)
  return route ? gatewayOwnerPrincipal(route.gatewayId, account) : account
}

export function readDirectEndpoints(runtime: KnotportRuntimeService): string[] | undefined {
  return identities.get(runtime)?.()?.directEndpoints()
}

// A shadow alone must not wake the connector or divert ordinary desktop approvals.
// Use the in-memory list here. The command path independently verifies fresh credentials.
export function hasGatewayTaskAccess(runtime: GatewayShadowRuntime): boolean {
  const route = routes.get(runtime)
  const identity = identities.get(runtime)?.()
  if (
    !gatewayNetworkEnabled() ||
    !route ||
    !identity?.registry ||
    identity.keypair?.publicKeyB64 !== route.encryptionKey
  ) {
    return false
  }
  return identity.registry.listDevices().some((row) => {
    if (!row.gatewayGrant) {
      return false
    }
    const account = identity.runtime.getConnectorCloud()?.knownAccount() ?? null
    return !!grantedGatewayPhone(
      row,
      route.encryptionKey,
      route.gatewayId,
      gatewayOwnerPrincipal(route.gatewayId, account)
    )
  })
}

export function readGatewayRoute(
  runtime: GatewayShadowRuntime
): GatewayRouteAdvertisement | undefined {
  return !gatewayAccountDeliveryEnabled() && hasGatewayTaskAccess(runtime)
    ? routes.get(runtime)
    : undefined
}

export function gatewayGrantsChanged(runtime: GatewayShadowRuntime): void {
  const visible = !!readGatewayRoute(runtime)
  if (visible === advertised.has(runtime)) {
    return
  }
  if (visible) {
    advertised.add(runtime)
  } else {
    advertised.delete(runtime)
  }
  listeners.get(runtime)?.()
}

export function onGatewayRouteChanged(runtime: KnotportRuntimeService, listener: () => void): void {
  listeners.set(runtime, listener)
}

export function clearGatewayRoute(runtime: GatewayShadowRuntime): void {
  advertised.delete(runtime)
  routes.delete(runtime)
  disposers.get(runtime)?.()
  identities.delete(runtime)
  disposers.delete(runtime)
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
  if (identities.get(runtime)?.()?.registry !== identity.registry) {
    return
  }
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
    if (advertised.has(runtime) && readGatewayRoute(runtime)) {
      listeners.get(runtime)?.()
    } else {
      gatewayGrantsChanged(runtime)
    }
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
