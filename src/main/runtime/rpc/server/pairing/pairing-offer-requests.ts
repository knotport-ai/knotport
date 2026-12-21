/** Pairing offers requested by this host's owner: the desktop's Settings and `knotport pair` mint the same offers. */
import {
  decodePairingOffer,
  encodePairingOffer
} from '../../../../../shared/remote-runtime/pairing/pairing'
import type { MobilePairingConnectionMode } from '../../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import {
  allowsManagedRelay,
  allowsOwnGateway,
  connectionModeForRoutePolicy,
  routePolicyFromConnectionMode,
  type PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import type { MobileRelayMintFailure } from '../../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import type { PairingAdminRpcContext } from '../../core'
import type { DesktopPairingNotification } from '../../../../../shared/remote-runtime/pairing/desktop-pairing-notification'
import type {
  PairingCreateOfferParams,
  PairingCreateOfferResult
} from '../../../../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import type { RuntimePairingReach } from '../../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import { renderServePairingQr } from '../../../../server/serve-pairing-output'
import { NETWORK_EXPOSURE_FAILED_GUIDANCE } from './network/network-exposure-guidance'
import { directPairingEndpoints } from './network/direct-endpoints'
import type { DefaultRouteInterfaceLookup } from './network/pairing-network-interfaces'
import type { RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import type { RuntimeRpcPairing } from '../runtime-rpc-pairing'
import {
  pairingUnavailable,
  type MobilePairingOffer,
  type MobilePairingOfferAvailable,
  type PairingOfferUnavailable
} from '../runtime-rpc-pairing-types'
import { getWindowsDefaultRouteInterfaceNames } from './network/windows-default-route-interfaces'
import {
  isLoopbackPinned,
  noPairingAddress,
  servesThisComputerOnly,
  pairingAddress
} from './pairing-address'

export type PairingOfferServer = Pick<
  RuntimeRpcPairing,
  'getNetworkExposureBindHost' | 'ensureNetworkExposure' | 'createPairingOffer'
> & {
  createMobilePairingOffer(args: {
    address?: string | null
    connectionMode?: MobilePairingConnectionMode
    routePolicy?: PhoneRoutePolicy
    localFallback?: boolean
    name?: string
    rotate?: boolean
    offerTtlMs?: number
    createdByDeviceId?: string
    reach?: RuntimePairingReach
    exposure?: 'widen' | 'as-bound'
  }): Promise<MobilePairingOffer>
  getBoundWebSocketHost(): string | null
  getWebSocketEndpoint(): string | null
  /** The linked cloud gateway's part of a phone pairing code; empty when this host has no link. */
  gatewayLinkPairing?(): Promise<{ link?: string }>
}

export async function requestMobilePairingOffer(
  server: PairingOfferServer,
  args: {
    address?: string
    connectionMode?: MobilePairingConnectionMode
    routePolicy?: PhoneRoutePolicy
    /** Transient LAN fallback after a Relay mint failure; preserves intended route policy on the device row. */
    localFallback?: boolean
    /** Only clients that implement gateway routes may request an extended offer. */
    gatewayRoutes?: boolean
    rotate?: boolean
    // Unset leaves the offer without an expiry, as headless serve/knotportd mint today.
    offerTtlMs?: number
    createdByDeviceId?: string
  },
  lookup: DefaultRouteInterfaceLookup = getWindowsDefaultRouteInterfaceNames
): Promise<
  | PairingOfferUnavailable
  | (Omit<MobilePairingOfferAvailable, 'endpoint'> & { endpoint: string | null })
> {
  const effectivePolicy: PhoneRoutePolicy =
    args.routePolicy ?? routePolicyFromConnectionMode(args.connectionMode)
  const normalizedArgs: MobileOfferArgs = {
    ...args,
    routePolicy: effectivePolicy,
    connectionMode:
      args.connectionMode === 'local-only'
        ? 'local-only'
        : connectionModeForRoutePolicy(effectivePolicy)
  }
  if (!args.gatewayRoutes) {
    return mintMobilePairingOffer(server, normalizedArgs, lookup, false)
  }
  // Strictly respect routePolicy: never embed or query Own Cloud Gateway for same-network or knotport-cloud.
  const includeOwnGateway = allowsOwnGateway(effectivePolicy)
  const extras: { link?: string } = includeOwnGateway
    ? ((await server.gatewayLinkPairing?.().catch(() => ({}))) ?? {})
    : {}
  const offer = await mintMobilePairingOffer(
    server,
    normalizedArgs,
    lookup,
    includeOwnGateway && extras.link !== undefined
  )
  if (!offer.available) {
    return offer
  }
  // One scan pairs this host on its allowed networks and encodes the user-chosen route policy.
  try {
    const direct = await directPairingEndpoints(server, lookup)
    const decoded = decodePairingOffer(offer.pairingUrl)
    const others = direct.filter((endpoint) => endpoint !== decoded.endpoint)
    return {
      ...offer,
      routePolicy: effectivePolicy,
      pairingUrl: encodePairingOffer({
        ...decoded,
        routePolicy: effectivePolicy,
        ...(others.length > 0 ? { addresses: others } : {}),
        ...(includeOwnGateway && extras.link ? { link: extras.link } : {})
      })
    }
  } catch {
    return offer
  }
}

type MobileOfferArgs = Parameters<typeof requestMobilePairingOffer>[1]
type MobileOfferResult = Awaited<ReturnType<typeof requestMobilePairingOffer>>

async function mintMobilePairingOffer(
  server: PairingOfferServer,
  args: MobileOfferArgs,
  lookup: DefaultRouteInterfaceLookup,
  linked: boolean
): Promise<MobileOfferResult> {
  const effectivePolicy: PhoneRoutePolicy =
    args.routePolicy ?? routePolicyFromConnectionMode(args.connectionMode)
  const relayAllowed = allowsManagedRelay(effectivePolicy)
  if (linked && relayAllowed && args.connectionMode !== 'local-only' && !args.localFallback) {
    // Relay stays the first choice in 'auto'; when it cannot mint, the own cloud gateway still carries the phone
    // while surfacing why the managed gateway service was omitted and preserving routePolicy.
    const relayed = await mintMobilePairingOffer(server, args, lookup, false)
    if (relayed.available) {
      return relayed
    }
    const fallback = await mintMobilePairingOffer(
      server,
      { ...args, connectionMode: 'local-only', routePolicy: effectivePolicy, localFallback: true },
      lookup,
      true
    )
    return fallback.available && relayed.relayFailure
      ? { ...fallback, relayFailure: relayed.relayFailure }
      : fallback
  }
  const ip = await pairingAddress(server, args.address, lookup)
  // Relay works without a direct candidate; LAN-only must refuse when none is usable.
  // A linked computer under an own-gateway-allowing policy is reachable through its cloud gateway even without a LAN IP.
  if (!ip && (!relayAllowed || args.connectionMode === 'local-only') && !linked) {
    return noPairingAddress(server, 'mobile')
  }
  // Reuse never-scanned tokens until explicit rotation; authenticated entries remain independent.
  const offer = await server.createMobilePairingOffer({
    address: ip,
    connectionMode: relayAllowed ? args.connectionMode : 'local-only',
    routePolicy: effectivePolicy,
    localFallback: args.localFallback,
    // A Relay offer with no direct candidate advertises nothing a phone could dial, so it never
    // widens the listener beyond loopback for it, now or at a later launch (#36632, #53751).
    ...(ip ? {} : { exposure: 'as-bound' as const, reach: 'relay' as const }),
    rotate: args.rotate,
    name: `Mobile ${new Date().toLocaleDateString()}`,
    offerTtlMs: args.offerTtlMs,
    createdByDeviceId: args.createdByDeviceId
  })
  if (!offer.available) {
    return offer
  }
  // Unadvertised loopback fallback points at the scanning device; omit it from UI endpoints.
  return { ...offer, endpoint: ip ? offer.endpoint : null, routePolicy: effectivePolicy }
}

export async function requestRuntimePairingOffer(
  server: PairingOfferServer,
  args: {
    address?: string
    rotate?: boolean
    reach?: RuntimePairingReach
    grants?: readonly RuntimeDeviceGrant[]
    offerTtlMs?: number
    createdByDeviceId?: string
  },
  lookup: DefaultRouteInterfaceLookup = getWindowsDefaultRouteInterfaceNames
): Promise<ReturnType<PairingOfferServer['createPairingOffer']>> {
  const ip = await pairingAddress(server, args.address, lookup)
  if (!ip) {
    return noPairingAddress(server, 'runtime')
  }
  // Widen before advertising remote reach; this-computer intent must not trigger the irreversible widening (STA-2370).
  const thisComputerOnly = servesThisComputerOnly(args.reach, ip)
  if (!thisComputerOnly) {
    try {
      await server.ensureNetworkExposure()
    } catch (error) {
      console.error(
        '[mobile] Network exposure failed while creating a runtime pairing offer:',
        error
      )
      return pairingUnavailable('network_exposure_failed', NETWORK_EXPOSURE_FAILED_GUIDANCE)
    }
  }
  // Web/desktop runtime clients need full access instead of the phone allow-list.
  return server.createPairingOffer({
    address: ip,
    rotate: args.rotate,
    name: `Runtime ${new Date().toLocaleDateString()}`,
    scope: 'runtime',
    // Persist local reach so local authentication cannot expose the next launch to the LAN.
    reach: thisComputerOnly ? 'this-computer' : 'network',
    grants: args.grants,
    offerTtlMs: args.offerTtlMs,
    createdByDeviceId: args.createdByDeviceId
  })
}

// The terminal has no Relay notice: name the fix, and never suggest LAN to a loopback-only host.
function ownerRelayGuidance(
  failure: MobileRelayMintFailure | undefined,
  loopbackPinned: boolean
): string | null {
  if (!failure) {
    return null
  }
  if (failure.code === 'relay_signed_out') {
    return 'Knotport Relay needs this host signed in to Knotport. Run `knotport auth login` here, then retry.'
  }
  if (failure.code === 'relay_not_entitled') {
    return 'Knotport Relay isn’t included with the Knotport account this host is signed in to.'
  }
  if (failure.stage === 'provider_missing') {
    return 'Knotport Relay isn’t running on this host yet. Retry in a moment; `knotport auth status` shows whether this host is signed in.'
  }
  return loopbackPinned ? 'Knotport Relay could not create a pairing invite. Retry.' : null
}

export async function createOwnerPairingOffer(
  server: PairingOfferServer,
  params: PairingCreateOfferParams,
  lookup?: DefaultRouteInterfaceLookup,
  createdByDeviceId?: string
): Promise<PairingCreateOfferResult> {
  if (params.scope === 'mobile') {
    const offer = await requestMobilePairingOffer(
      server,
      {
        address: params.address,
        // Relay stays an explicit opt-in here, as on the desktop.
        connectionMode: params.relay ? 'automatic' : 'local-only',
        rotate: params.rotate,
        createdByDeviceId
      },
      lookup
    )
    if (!offer.available) {
      return {
        available: false,
        reason: offer.reason,
        guidance: ownerRelayGuidance(offer.relayFailure, isLoopbackPinned(server)) ?? offer.guidance
      }
    }
    return {
      available: true,
      scope: 'mobile',
      pairingUrl: offer.pairingUrl,
      endpoint: offer.endpoint,
      deviceId: offer.deviceId,
      webClientUrl: offer.webClientUrl,
      connectionMode: offer.connectionMode,
      qr: await renderServePairingQr(offer.pairingUrl)
    }
  }
  const offer = await requestRuntimePairingOffer(
    server,
    {
      address: params.address,
      rotate: params.rotate,
      grants: params.grantDesktopControl ? ['desktop-control'] : [],
      createdByDeviceId
    },
    lookup
  )
  if (!offer.available) {
    return { available: false, reason: offer.reason, guidance: offer.guidance }
  }
  return {
    available: true,
    scope: 'runtime',
    pairingUrl: offer.pairingUrl,
    endpoint: offer.endpoint,
    deviceId: offer.deviceId,
    webClientUrl: offer.webClientUrl,
    connectionMode: null,
    qr: null
  }
}

export function createOwnerPairingAdminContext(args: {
  server: PairingOfferServer
  listDevices: PairingAdminRpcContext['listDevices']
  revokeDevice: PairingAdminRpcContext['revokeDevice']
  setOriginClientInstance: (deviceId: string, clientInstanceId: string) => void
  onOfferCreated: (notification: DesktopPairingNotification) => void
}): PairingAdminRpcContext {
  return {
    listDevices: args.listDevices,
    revokeDevice: args.revokeDevice,
    create: async (params, createdByDeviceId, createdByClientInstanceId) => {
      const offer = await createOwnerPairingOffer(args.server, params, undefined, createdByDeviceId)
      if (offer.available) {
        if (createdByClientInstanceId) {
          args.setOriginClientInstance(offer.deviceId, createdByClientInstanceId)
        }
        args.onOfferCreated({
          kind: 'cli-offer-created',
          deviceId: offer.deviceId,
          scope: offer.scope,
          createdAt: Date.now()
        })
      }
      return offer
    }
  }
}
