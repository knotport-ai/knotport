import type { RpcRequest, RpcResponse } from '../core'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import { isGatewayCloudAdminMethod } from '../../../../shared/gateway/gateway-cloud-v1'
import {
  isGatewayLinkAdminMethod,
  type FormerCloudGateway,
  type GatewayLinkFailureReason
} from '../../../../shared/gateway/gateway-link-v1'
import { errorResponse } from '../responses/rpc-response'
import { RuntimeRpcState } from './runtime-rpc-state'

export class RuntimeRpcGatewayRouting extends RuntimeRpcState {
  private readonly isRelayAvailableForGateway = (): boolean =>
    this.mobileRelayPairingProvider?.isRelayAvailable?.() ??
    this.mobileRelayPairingProvider !== null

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
        keypair: this.e2eeKeypair,
        relayAvailable: this.isRelayAvailableForGateway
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
      clear?: true
      replace?: true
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
        publicRelayConfigured: boolean
        offlineAlertsEnrolled: boolean
        former: FormerCloudGateway[]
      }
    | { ok: false; message?: string; reason?: GatewayLinkFailureReason }
  > {
    const { gatewayNetworkFor } = await import('../../gateway/gateway-network-binding')
    const { gatewayLinkFailureReason } = await import('../../gateway/gateway-network-error')
    const { GATEWAY_SCHEMA_VERSION } = await import('../../../../shared/gateway/gateway-v1')
    const { gatewayAccountRuntime } = await import('../../gateway/gateway-account-runtime')
    const { GatewayLinkStatusSchema } = await import('../../../../shared/gateway/gateway-link-v1')
    try {
      const host = gatewayNetworkFor({
        runtime: this.runtime,
        registry: this.deviceRegistry,
        keypair: this.e2eeKeypair,
        relayAvailable: this.isRelayAvailableForGateway
      })
      const call = (name: string, extra: Record<string, unknown>): Promise<unknown> =>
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
        publicRelayConfigured: status.publicRelayConfigured === true,
        offlineAlertsEnrolled:
          gatewayAccountRuntime(this.runtime)?.offlineAlertsEnrolled() ?? false,
        former: status.former ?? []
      }
    } catch (error) {
      // A gateway that is off has no link to show; a refused code carries its own reason.
      const reason = gatewayLinkFailureReason(error)
      return method === 'gateway.admin.linkStatus'
        ? { ok: false }
        : {
            ok: false,
            message: error instanceof Error ? error.message : undefined,
            ...(reason ? { reason } : {})
          }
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
        keypair: this.e2eeKeypair,
        relayAvailable: this.isRelayAvailableForGateway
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
        keypair: this.e2eeKeypair,
        relayAvailable: this.isRelayAvailableForGateway
      },
      request,
      socket,
      signal,
      reply
    )
  }
}
