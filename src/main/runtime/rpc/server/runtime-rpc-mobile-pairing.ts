import type { MobilePairingConnectionMode } from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import {
  allowsManagedRelay,
  allowsOwnGateway,
  connectionModeForRoutePolicy,
  extractOwnGatewayHost,
  routePolicyFromConnectionMode,
  type PhoneRouteConfig,
  type PhoneRoutePolicy
} from '../../../../shared/remote-runtime/pairing/phone-route-policy'
import type {
  PairingSetRoutePolicyParams,
  PairingSetRoutePolicyResult
} from '../../../../shared/remote-runtime/relay/mobile-relay-credential-contract'
import { withTestRelayInvite } from './pairing/runtime-relay-test-invite'
import { NETWORK_EXPOSURE_FAILED_GUIDANCE } from './pairing/network/network-exposure-guidance'
import { createOwnerPairingAdminContext } from './pairing/pairing-offer-requests'
import { createDelegatedPhoneServerOffer } from './pairing/delegated-phone-server-offers'
import { mintAutomaticMobilePairingOffer } from './pairing/mobile-pairing-offer-mint'
import type { DeviceEntry } from './pairing/device-entry'
import type { RuntimePairingReach } from '../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { PairingAdminRpcContext, RpcContext } from '../core'
import { RuntimeRpcBotShareOffers } from './runtime-rpc-bot-share-offers'
import { withTimeout } from '../../../../shared/concurrency/promise-timeout-fallback'
import {
  DEVICE_REGISTRY_UNAVAILABLE_GUIDANCE,
  RELAY_PAIRING_REQUEST_SUPERSEDED,
  pairingUnavailable,
  type MobilePairingOffer,
  type PairingOfferUnavailable
} from './runtime-rpc-pairing-types'

// How long an automatic mint waits for an on-demand Relay install before reporting it missing.
const RELAY_PROVIDER_INSTALL_WAIT_MS = 15_000

export class RuntimeRpcMobilePairing extends RuntimeRpcBotShareOffers {
  protected override ownerPairingAdmin(): PairingAdminRpcContext {
    return createOwnerPairingAdminContext({
      server: this,
      listDevices: () => this.listPairingDevices(),
      revokeDevice: (deviceId) => this.revokePairingDevice(deviceId),
      setOriginClientInstance: (deviceId, id) =>
        this.deviceRegistry?.setOriginClientInstance(deviceId, id),
      onOfferCreated: (notification) => this.emitDesktopPairingNotification(notification)
    })
  }

  protected override delegatedPhoneServerOffers(
    device: DeviceEntry
  ): RpcContext['delegatedPhoneServerOffers'] {
    // Only a phone a paired desktop relays here; its own pairings chain to that row.
    if (device.scope !== 'mobile' || !device.parentDeviceId) {
      return undefined
    }
    return { create: (params) => createDelegatedPhoneServerOffer(this, device, params) }
  }

  async createMobilePairingOffer(args: {
    address?: string | null
    connectionMode?: MobilePairingConnectionMode
    routePolicy?: PhoneRoutePolicy
    /** Transient LAN fallback after a Relay mint failure: omits Relay from this offer without locking the device row to `local-only`. */
    localFallback?: boolean
    name?: string
    rotate?: boolean
    offerTtlMs?: number
    createdByDeviceId?: string
    reach?: RuntimePairingReach
    // 'as-bound': advertise only what the listener answers now and never widen it.
    exposure?: 'widen' | 'as-bound'
  }): Promise<MobilePairingOffer> {
    // Network pairing opts into LAN exposure: widen before advertising QR endpoints; failed widening stays unavailable on loopback (STA-2370).
    try {
      if (args.exposure !== 'as-bound') {
        await this.ensureNetworkExposure()
      }
    } catch (error) {
      console.error(
        '[runtime] Network exposure failed while creating a mobile pairing offer:',
        error
      )
      return pairingUnavailable('network_exposure_failed', NETWORK_EXPOSURE_FAILED_GUIDANCE)
    }
    const effectiveMode: MobilePairingConnectionMode =
      args.connectionMode === 'local-only' ||
      (args.routePolicy !== undefined && !allowsManagedRelay(args.routePolicy))
        ? 'local-only'
        : 'automatic'
    if (effectiveMode === 'local-only') {
      this.mobilePairingOfferGeneration += 1
      return this.createMobilePairingOfferSerial(args, this.mobilePairingOfferGeneration)
    }
    const address = args.address ?? null
    const rotate = args.rotate === true
    const inFlight = this.mobileRelayPairingOfferInFlight
    if (
      inFlight?.generation === this.mobilePairingOfferGeneration &&
      inFlight.address === address &&
      inFlight.createdByDeviceId === args.createdByDeviceId &&
      (inFlight.rotate || !rotate)
    ) {
      return inFlight.request
    }
    // Why: every request that is not coalesced above supersedes the older one, rotating or not.
    const generation = ++this.mobilePairingOfferGeneration
    const request = this.mobileRelayPairingOfferQueue.then(() =>
      generation === this.mobilePairingOfferGeneration
        ? this.createMobilePairingOfferSerial(args, generation)
        : this.relayPairingRequestSuperseded()
    )
    this.mobileRelayPairingOfferQueue = request.then(
      () => undefined,
      () => undefined
    )
    this.mobileRelayPairingOfferInFlight = {
      generation,
      address,
      rotate,
      createdByDeviceId: args.createdByDeviceId,
      request
    }
    void request.then(
      () => {
        if (this.mobileRelayPairingOfferInFlight?.request === request) {
          this.mobileRelayPairingOfferInFlight = null
        }
      },
      () => {
        if (this.mobileRelayPairingOfferInFlight?.request === request) {
          this.mobileRelayPairingOfferInFlight = null
        }
      }
    )
    return request
  }

  protected async createMobilePairingOfferSerial(
    args: {
      address?: string | null
      connectionMode?: MobilePairingConnectionMode
      routePolicy?: PhoneRoutePolicy
      localFallback?: boolean
      name?: string
      rotate?: boolean
      offerTtlMs?: number
      createdByDeviceId?: string
      reach?: RuntimePairingReach
    },
    generation: number
  ): Promise<MobilePairingOffer> {
    // Renderer input is untrusted; only explicit local-only or non-relay policy may suppress Relay provisioning.
    const connectionMode =
      args.connectionMode === 'local-only' ||
      (args.routePolicy !== undefined && !allowsManagedRelay(args.routePolicy))
        ? 'local-only'
        : 'automatic'
    const registry = this.deviceRegistry
    // Expired offers leave through discard so their Relay invites are revoked too.
    for (const expired of registry?.listExpiredPairingOffers('mobile') ?? []) {
      this.discardPendingMobilePairingDevice(expired.deviceId)
    }
    if (connectionMode === 'local-only') {
      return this.createLocalMobilePairingOffer(args)
    }
    return this.createAutomaticMobilePairingOffer(args, generation)
  }

  private queuePendingMobileRelayRevokes(createdByDeviceId?: string): boolean {
    for (const offer of this.deviceRegistry?.listPendingDevices('mobile', createdByDeviceId) ??
      []) {
      if (offer.relayBinding && !this.queueRelayDeviceRevoke(offer.relayBinding)) {
        return false
      }
    }
    return true
  }

  private createLocalMobilePairingOffer(args: {
    address?: string | null
    routePolicy?: PhoneRoutePolicy
    localFallback?: boolean
    name?: string
    rotate?: boolean
    offerTtlMs?: number
    createdByDeviceId?: string
    reach?: RuntimePairingReach
  }): MobilePairingOffer {
    const registry = this.deviceRegistry
    const persistedPolicy: PhoneRoutePolicy = args.localFallback
      ? args.routePolicy === 'knotport-cloud'
        ? 'knotport-cloud'
        : 'auto'
      : args.routePolicy && !allowsManagedRelay(args.routePolicy)
        ? args.routePolicy
        : 'same-network'
    const persistedMode: MobilePairingConnectionMode = connectionModeForRoutePolicy(persistedPolicy)
    const pending = registry?.getPendingDevice(
      'mobile',
      args.offerTtlMs,
      [],
      args.createdByDeviceId
    )
    const switchingPendingMode =
      (registry?.hasPendingMobileOfferRequiringRotation(
        persistedMode,
        pending != null,
        args.createdByDeviceId,
        persistedPolicy
      ) ??
        false) ||
      (args.localFallback === true && pending?.relayBinding !== undefined)
    if (
      (args.rotate || switchingPendingMode) &&
      !this.queuePendingMobileRelayRevokes(args.createdByDeviceId)
    ) {
      return pairingUnavailable(
        'device_registry_unavailable',
        'Could not persist Relay cleanup before rotating the pairing code.'
      )
    }
    const direct = this.createPairingOffer({
      ...args,
      rotate: args.rotate || switchingPendingMode,
      scope: 'mobile'
    })
    if (!direct.available) {
      return direct
    }
    const createdNewPendingDevice = pending?.deviceId !== direct.deviceId
    if (!this.storeMobilePhoneRoutePolicy(direct.deviceId, persistedPolicy)) {
      if (createdNewPendingDevice) {
        this.discardPendingMobilePairingDevice(direct.deviceId)
      }
      return pairingUnavailable('device_registry_unavailable', DEVICE_REGISTRY_UNAVAILABLE_GUIDANCE)
    }
    return { ...direct, connectionMode: 'local-only', routePolicy: persistedPolicy }
  }

  private createAutomaticMobilePairingOffer(
    args: {
      address?: string | null
      routePolicy?: PhoneRoutePolicy
      name?: string
      rotate?: boolean
      offerTtlMs?: number
      createdByDeviceId?: string
      reach?: RuntimePairingReach
    },
    generation: number
  ): Promise<MobilePairingOffer> {
    return mintAutomaticMobilePairingOffer(
      {
        validatePrerequisites: (prereqArgs) => this.validatePairingOfferPrerequisites(prereqArgs),
        getRelayProvider: () => this.mobileRelayPairingProvider,
        installRelayProvider: this.mobileRelayPairingProviderInstaller,
        isGenerationCurrent: (gen) => gen === this.mobilePairingOfferGeneration,
        getDeviceRegistry: () => this.deviceRegistry,
        getE2EEPublicKey: () => this.getE2EEPublicKey(),
        createDirectOffer: (directArgs) =>
          this.createPairingOffer({ ...directArgs, scope: 'mobile' }),
        storeConnectionMode: (deviceId, mode) =>
          this.storeMobilePairingConnectionMode(deviceId, mode),
        storeRoutePolicy: (deviceId, policy) => this.storeMobilePhoneRoutePolicy(deviceId, policy),
        setRelayDeviceBinding: (deviceId, binding) => this.setRelayDeviceBinding(deviceId, binding),
        queuePendingRelayRevokes: (createdByDeviceId) =>
          this.queuePendingMobileRelayRevokes(createdByDeviceId),
        queueRelayDeviceRevoke: (binding) => this.queueRelayDeviceRevoke(binding),
        queueOrRetainRelayDeviceRevoke: (deviceId, binding) =>
          this.queueOrRetainRelayDeviceRevoke(deviceId, binding),
        discardPendingDevice: (deviceId) => this.discardPendingMobilePairingDevice(deviceId),
        superseded: () => this.relayPairingRequestSuperseded()
      },
      args,
      generation
    )
  }

  private storeMobilePairingConnectionMode(
    deviceId: string,
    connectionMode: MobilePairingConnectionMode
  ): boolean {
    try {
      return this.deviceRegistry?.setMobilePairingConnectionMode(deviceId, connectionMode) ?? false
    } catch (error) {
      console.error('[runtime] Failed to persist the pairing connection mode:', error)
      return false
    }
  }

  private storeMobilePhoneRoutePolicy(deviceId: string, routePolicy: PhoneRoutePolicy): boolean {
    try {
      return this.deviceRegistry?.setPhoneRoutePolicy(deviceId, routePolicy) ?? false
    } catch (error) {
      console.error('[runtime] Failed to persist the pairing route policy:', error)
      return false
    }
  }

  /** Reads host-wide remote route availability paired with one device's active route policy. */
  async readPhoneRouteConfig(deviceId: string): Promise<{
    routeConfig: PhoneRouteConfig
    linkEndpoint: string | null
  }> {
    const policy =
      this.deviceRegistry?.getPhoneRoutePolicy(deviceId) ??
      routePolicyFromConnectionMode(
        this.deviceRegistry?.getMobilePairingConnectionMode(deviceId) ?? undefined
      )
    const { gatewayLinkRuntime } = await import('../../gateway/gateway-link-runtime')
    const linkRuntime = gatewayLinkRuntime(this.runtime)
    const tunnelEndpoint = linkRuntime?.tunnelEndpoint() ?? null
    const cloudGateway = linkRuntime?.forPhones().cloudGateway ?? null
    const hasOwnGateway = tunnelEndpoint !== null
    const ownGatewayHost = hasOwnGateway
      ? extractOwnGatewayHost(tunnelEndpoint, cloudGateway?.label)
      : null
    const relayAvailable =
      this.mobileRelayPairingProvider?.isRelayAvailable?.() ??
      this.mobileRelayPairingProvider !== null
    return {
      routeConfig: {
        routePolicy: policy,
        hasOwnGateway,
        ownGatewayHost,
        relayAvailable
      },
      linkEndpoint: allowsOwnGateway(policy) ? tunnelEndpoint : null
    }
  }

  protected override async updatePhoneRoutePolicyForSocket(
    deviceId: string,
    connectionId: string,
    params: PairingSetRoutePolicyParams
  ): Promise<PairingSetRoutePolicyResult> {
    const updated = await this.setPhoneRoutePolicy(deviceId, params.routePolicy, {
      excludeConnectionId: connectionId
    })
    if (!updated.saved || !updated.result) {
      throw new Error('mobile_device_not_found')
    }
    return updated.result
  }

  /** Updates one paired phone's route policy immediately from Desktop UI or phone RPC. */
  async setPhoneRoutePolicy(
    deviceId: string,
    routePolicy: PhoneRoutePolicy,
    options?: { excludeConnectionId?: string }
  ): Promise<{ saved: boolean; result?: PairingSetRoutePolicyResult }> {
    const registry = this.deviceRegistry
    const device = registry?.getDevice(deviceId)
    if (!registry || device?.scope !== 'mobile') {
      return { saved: false }
    }
    const saved = this.storeMobilePhoneRoutePolicy(deviceId, routePolicy)
    if (!saved) {
      return { saved: false }
    }
    if (!allowsManagedRelay(routePolicy)) {
      const parentId = device.forkedFrom
      const targetRow =
        parentId && registry.getDevice(parentId)?.relayBinding
          ? registry.getDevice(parentId)
          : device
      if (targetRow?.relayBinding) {
        this.queueRelayDeviceRevoke(targetRow.relayBinding)
        registry.setRelayBinding(targetRow.deviceId, undefined)
      }
      this.mobileRelayPairingProvider?.onDemandStateChanged?.()
    }
    this.mobileSocketWiring?.closeSockets((socket) => {
      if (socket.device.deviceId !== deviceId) {
        return false
      }
      if (
        options?.excludeConnectionId !== undefined &&
        socket.connectionId === options.excludeConnectionId
      ) {
        return false
      }
      if (socket.transport.transport === 'relay' && !allowsManagedRelay(routePolicy)) {
        return true
      }
      if (
        socket.transport.transport === 'direct' &&
        socket.transport.gatewayLink === true &&
        !allowsOwnGateway(routePolicy)
      ) {
        return true
      }
      return false
    })
    this.announcePairedDevicesChanged()
    const { routeConfig, linkEndpoint } = await this.readPhoneRouteConfig(deviceId)
    const relay = allowsManagedRelay(routePolicy)
      ? (this.mobileRelayPairingProvider?.getLiveRelayEndpoint?.() ?? null)
      : null
    return {
      saved: true,
      result: {
        routePolicy,
        routeConfig,
        linkEndpoint,
        relay
      }
    }
  }

  /** Test-only, dev builds (runtime-relay-endpoint.ts): a paired-desktop offer with a Relay invite. */
  withTestRelayInvite<T extends { pairingUrl: string; deviceId: string }>(offer: T) {
    return withTestRelayInvite(offer, {
      provider: async () => {
        const install = this.mobileRelayPairingProviderInstaller
        if (!this.mobileRelayPairingProvider && install) {
          await withTimeout(install(), RELAY_PROVIDER_INSTALL_WAIT_MS, undefined)
        }
        return this.mobileRelayPairingProvider
      },
      bind: (deviceId, binding) => this.setRelayDeviceBinding(deviceId, binding),
      retain: (deviceId, binding) => this.queueOrRetainRelayDeviceRevoke(deviceId, binding)
    })
  }

  protected relayPairingRequestSuperseded(): PairingOfferUnavailable {
    return RELAY_PAIRING_REQUEST_SUPERSEDED
  }

  /** Drop a never-scanned mobile pending credential after a failed Anywhere mint. */
  discardPendingMobilePairingDevice(deviceId: string): void {
    const device = this.deviceRegistry?.getDevice(deviceId)
    if (!device || device.scope !== 'mobile' || device.lastSeenAt !== 0) {
      return
    }
    if (device.relayBinding && !this.queueRelayDeviceRevoke(device.relayBinding)) {
      return
    }
    try {
      this.deviceRegistry?.removeDevice(deviceId)
    } catch (error) {
      console.error('[runtime] Failed to drop an unused mobile pairing credential:', error)
    }
  }
}
