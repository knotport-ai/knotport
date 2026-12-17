import type { FormerCloudGateway } from '../../../../shared/gateway/gateway-link-v1'
import { registerPairedOwnerExecutionHost } from '../../../security/paired-owner-execution'
import { botShareGivenName } from '../../../../shared/bots/bot-home-of'
import { teamSharingOn } from '../../../bots/team-share/team-sharing-switch'
import type { WebSocket } from 'ws'
import type { RpcRequest, RpcResponse } from '../core'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import { isGatewayCloudAdminMethod } from '../../../../shared/gateway/gateway-cloud-v1'
import { isGatewayLinkAdminMethod } from '../../../../shared/gateway/gateway-link-v1'
import { errorResponse } from '../responses/rpc-response'
import type { TerminalStreamFrame } from '../../../../shared/terminal/stream/terminal-stream-protocol'
import { DeviceRegistry } from './pairing/device-registry'
import { BotShareDeviceStore } from './pairing/bot-share-device-store'
import { botSharedWithAccount } from '../../../bots/team-share/bot-share-access'
import { loadOrCreateE2EEKeypair, type E2EEKeypair } from './pairing/e2ee-keypair'
import { ensureHostInstanceIdentity, type HostIdentityOutcome } from '../../host-instance-identity'
import { RuntimeRpcState } from './runtime-rpc-state'
import { RuntimeBinaryChannels } from './runtime-binary-channels'
import {
  DEVICE_REGISTRY_UNAVAILABLE_GUIDANCE,
  E2EE_KEY_UNAVAILABLE_GUIDANCE,
  pairingUnavailable,
  type PairingIdentityInitialization
} from './runtime-rpc-pairing-types'

export class RuntimeRpcBinaryRouting extends RuntimeRpcState {
  /** A channel closes like its stream's own socket would: its stream cleanups, then its handlers. */
  protected readonly binaryChannels = new RuntimeBinaryChannels((connectionId) => {
    this.runtime.cleanupSubscriptionsForConnection(connectionId)
    this.binaryMessageRouter.deleteConnection(connectionId)
  })

  protected async dispatchGatewayOwner(request: RpcRequest, owner: boolean): Promise<RpcResponse> {
    if (
      !owner ||
      request.executionHost !== undefined ||
      (!isGatewayCloudAdminMethod(request.method) &&
        !isGatewayLinkAdminMethod(request.method) &&
        ![
          'gateway.admin.grant',
          'gateway.admin.revoke',
          'gateway.admin.release',
          'gateway.admin.cancel'
        ].includes(request.method))
    ) {
      return errorResponse(
        request.id,
        { runtimeId: this.runtime.getRuntimeId() },
        'gateway_forbidden',
        'Only the local owner can administer the gateway.'
      )
    }
    const { gatewayNetworkFor, gatewayRpcResponse } =
      await import('../../gateway/gateway-network-binding')
    return gatewayRpcResponse(request, this.runtime, () =>
      gatewayNetworkFor({
        runtime: this.runtime,
        registry: this.deviceRegistry,
        keypair: this.e2eeKeypair
      }).admin(request.method, request.params)
    )
  }

  /** The desktop's own control for this computer's link to a cloud gateway; the CLI reaches the same. */
  async gatewayLink(
    method:
      | 'gateway.admin.linkStatus'
      | 'gateway.admin.linkJoin'
      | 'gateway.admin.linkLeave'
      | 'gateway.admin.linkPublic'
      | 'gateway.admin.linkSettle'
      | 'gateway.admin.linkUse',
    params: {
      code?: string
      activate?: boolean
      enabled?: boolean
      address?: string
      gatewayId?: string
      choice?: 'remove' | 'keep'
    }
  ): Promise<
    | {
        ok: true
        link: {
          relayGatewayId: string
          relayLabel: string
          url: string
          connected: boolean
          phones: number
          open: boolean
        } | null
        publicAccess: boolean
        publicUrl: string | null
        former: FormerCloudGateway[]
      }
    | { ok: false; message?: string }
  > {
    const { gatewayNetworkFor } = await import('../../gateway/gateway-network-binding')
    const { GATEWAY_SCHEMA_VERSION } = await import('../../../../shared/gateway/gateway-v1')
    const { GatewayLinkStatusSchema } = await import('../../../../shared/gateway/gateway-link-v1')
    try {
      const host = gatewayNetworkFor({
        runtime: this.runtime,
        registry: this.deviceRegistry,
        keypair: this.e2eeKeypair
      })
      const call = (name: string, extra: object): Promise<unknown> =>
        host.admin(name, { schemaVersion: GATEWAY_SCHEMA_VERSION, ...extra })
      if (method !== 'gateway.admin.linkStatus') {
        await call(method, params)
      }
      const status = GatewayLinkStatusSchema.parse(await call('gateway.admin.linkStatus', {}))
      if (status.role !== 'origin') {
        return { ok: false }
      }
      const link = status.link
      return {
        ok: true,
        link: link && {
          relayGatewayId: link.relayGatewayId,
          relayLabel: link.relayLabel,
          url: link.url,
          connected: link.connected,
          phones: link.phones,
          open: link.open === true
        },
        publicAccess: status.publicAccess === true,
        publicUrl: status.publicUrl ?? null,
        former: status.former ?? []
      }
    } catch (error) {
      // A gateway that is off has no link to show; a refused code carries its own reason.
      return method === 'gateway.admin.linkStatus'
        ? { ok: false }
        : { ok: false, message: error instanceof Error ? error.message : undefined }
    }
  }

  /** The desktop's own control for a paired phone's task access; the CLI reaches the same grant. */
  async setGatewayTaskAccess(deviceId: string, enabled: boolean): Promise<boolean> {
    const { gatewayNetworkFor } = await import('../../gateway/gateway-network-binding')
    const { GATEWAY_SCHEMA_VERSION } = await import('../../../../shared/gateway/gateway-v1')
    try {
      await gatewayNetworkFor({
        runtime: this.runtime,
        registry: this.deviceRegistry,
        keypair: this.e2eeKeypair
      }).admin(enabled ? 'gateway.admin.grant' : 'gateway.admin.revoke', {
        schemaVersion: GATEWAY_SCHEMA_VERSION,
        deviceId
      })
      return true
    } catch {
      // A phone that has not connected yet, or a gateway that is off, cannot be granted.
      return false
    }
  }

  protected async dispatchGatewayDevice(
    request: RpcRequest,
    socket: AuthenticatedMobileSocket | undefined,
    signal: AbortSignal | undefined,
    reply: (response: RpcResponse) => void
  ): Promise<void> {
    const { dispatchGatewayPhone } = await import('../../gateway/gateway-network-binding')
    return dispatchGatewayPhone(
      {
        runtime: this.runtime,
        registry: this.deviceRegistry,
        keypair: this.e2eeKeypair
      },
      request,
      socket,
      signal,
      reply
    )
  }

  protected registerBinaryStreamHandler(
    connectionId: string | undefined,
    streamId: number,
    handler: (frame: TerminalStreamFrame) => void
  ): () => void {
    return this.binaryMessageRouter.registerTerminalStream(connectionId, streamId, handler)
  }

  protected registerBinaryMessageHandler(
    connectionId: string | undefined,
    handler: (bytes: Uint8Array<ArrayBufferLike>) => void
  ): () => void {
    return this.binaryMessageRouter.registerRawMessage(connectionId, handler)
  }

  /** Binary frames are client data (terminal input, uploads), so they are use on every socket. */
  protected handleWebSocketBinaryMessage(bytes: Uint8Array<ArrayBufferLike>, ws: WebSocket): void {
    if (this.idleStopFenced || this.candidateFenced) {
      return
    }
    this.lastClientRequestAt = Date.now()
    const connectionId = this.mobileSocketWiring?.getConnectionId(ws)
    // A paired client's relayed channel goes to its own host link, never to a stream here.
    if (connectionId && this.mobileDesktopRelay?.binaryLanes.route(connectionId, bytes)) {
      return
    }
    const routed =
      connectionId !== undefined &&
      this.binaryChannels.route(connectionId, bytes, (channelConnectionId, payload) =>
        this.binaryMessageRouter.dispatch(channelConnectionId, payload)
      )
    if (!routed) {
      this.binaryMessageRouter.dispatch(connectionId, bytes)
    }
  }

  protected registerWebSocketDispatchAbort(ws: WebSocket): {
    signal: AbortSignal
    dispose: () => void
  } {
    const abortController = new AbortController()
    if (ws.readyState !== ws.OPEN) {
      abortController.abort()
      return { signal: abortController.signal, dispose: () => {} }
    }

    let state = this.wsDispatchAbortStates.get(ws)
    if (!state) {
      state = {
        controllers: new Set(),
        abortOnClose: () => this.abortWebSocketDispatches(ws)
      }
      this.wsDispatchAbortStates.set(ws, state)
      // Why: many streaming RPCs share one WebSocket; one socket-level abort fan-out avoids MaxListenersExceededWarning.
      ws.on('close', state.abortOnClose)
      ws.on('error', state.abortOnClose)
    }
    state.controllers.add(abortController)

    return {
      signal: abortController.signal,
      dispose: () => {
        const current = this.wsDispatchAbortStates.get(ws)
        if (!current) {
          return
        }
        current.controllers.delete(abortController)
        if (current.controllers.size > 0) {
          return
        }
        this.wsDispatchAbortStates.delete(ws)
        ws.off('close', current.abortOnClose)
        ws.off('error', current.abortOnClose)
      }
    }
  }

  protected abortWebSocketDispatches(ws: WebSocket): void {
    const state = this.wsDispatchAbortStates.get(ws)
    if (!state) {
      return
    }
    this.wsDispatchAbortStates.delete(ws)
    ws.off('close', state.abortOnClose)
    ws.off('error', state.abortOnClose)
    for (const controller of state.controllers) {
      controller.abort()
    }
    state.controllers.clear()
  }

  /** Reads the pairing identity and serves it (or its failure) from here on. */
  protected loadPairingIdentity(): PairingIdentityInitialization {
    const identity = this.initializePairingIdentity()
    this.deviceRegistry = identity.ok ? identity.deviceRegistry : null
    this.botShareDevices = identity.ok ? identity.botShareDevices : null
    this.e2eeKeypair = identity.ok ? identity.e2eeKeypair : null
    this.pairingInitializationFailure = identity.ok ? null : identity.failure
    this.deviceRegistry?.setOnPairedDevicesChanged(() => {
      this.runtime.republishClientHostedBrowserRows()
      this.announcePairedDevicesChanged()
    })
    this.runtime.republishClientHostedBrowserRows()
    return identity
  }

  /** A paired-device change; RuntimeRpcMobileDevices also tells relayed servers. */
  protected announcePairedDevicesChanged(): void {
    this.onPairedDevicesChanged?.()
  }

  protected initializePairingIdentity(): PairingIdentityInitialization {
    try {
      logHostIdentityOutcome(ensureHostInstanceIdentity(this.userDataPath))
    } catch (error) {
      // A rotation that started but could not finish must not be served; the next start finishes it.
      console.error('[runtime] Failed to finish rotating the pairing identity:', error)
      return {
        ok: false,
        failure: pairingUnavailable('e2ee_key_unavailable', E2EE_KEY_UNAVAILABLE_GUIDANCE)
      }
    }
    let deviceRegistry: DeviceRegistry
    try {
      deviceRegistry = new DeviceRegistry(this.userDataPath)
    } catch (error) {
      console.error('[runtime] Failed to initialize pairing registry:', error)
      return {
        ok: false,
        failure: pairingUnavailable(
          'device_registry_unavailable',
          DEVICE_REGISTRY_UNAVAILABLE_GUIDANCE
        )
      }
    }
    let e2eeKeypair: E2EEKeypair
    try {
      e2eeKeypair = loadOrCreateE2EEKeypair(this.userDataPath)
    } catch (error) {
      console.error('[runtime] Failed to initialize E2EE identity:', error)
      return {
        ok: false,
        failure: pairingUnavailable('e2ee_key_unavailable', E2EE_KEY_UNAVAILABLE_GUIDANCE)
      }
    }
    registerPairedOwnerExecutionHost(
      this.userDataPath,
      () => this.runtime.getConnectorCloud()?.signedInAccount() ?? null,
      (id) =>
        deviceRegistry.listDevices({ fresh: true }).find((device) => device.deviceId === id) ?? null
    )
    // Read beside the registry, so an identity reset that wipes one wipes both.
    return {
      ok: true,
      deviceRegistry,
      botShareDevices: new BotShareDeviceStore(
        this.userDataPath,
        // Off, no teammate's device signs in or acts; its row stays stored.
        (grant) => teamSharingOn() && botSharedWithAccount(this.runtime.bots.list(), grant),
        (grant) =>
          botShareGivenName(
            this.runtime.bots.list().find((bot) => bot.id === grant.botId) ?? {},
            grant.accountId
          )
      ),
      e2eeKeypair
    }
  }
}

function logHostIdentityOutcome(outcome: HostIdentityOutcome): void {
  if (outcome.kind === 'kept') {
    console.error(
      '[runtime] Could not apply KNOTPORT_INSTANCE_ID; serving the existing pairing identity unchanged. Knotport retries on the next start.',
      outcome.error
    )
  } else if (outcome.kind === 'rotated' && outcome.reason === 'instance_changed') {
    // Loud on purpose: a value that changes on every start would un-pair clients each time.
    console.error(
      '[runtime] KNOTPORT_INSTANCE_ID differs from the value recorded with this pairing identity, so Knotport created a new identity and removed all paired devices. Clients must pair with this host again. If this host was not copied, set KNOTPORT_INSTANCE_ID to a value that stays the same across restarts.'
    )
  } else if (outcome.kind === 'rotated') {
    console.error(
      '[runtime] Finished an interrupted pairing identity rotation. Clients must pair with this host again.'
    )
  }
}
