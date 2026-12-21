import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
import type { PairingRpcContext } from '../core'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { MobileRelayPairingProvider } from './runtime-rpc-pairing-types'
import type {
  PairingSetRoutePolicyParams,
  PairingSetRoutePolicyResult
} from '../../../../shared/remote-runtime/relay/mobile-relay-credential-contract'

/** Relay & route-policy pairing calls answer only for the socket that asked, so a phone can manage only its own binding. */
export function socketPairingRpcContext(
  provider: MobileRelayPairingProvider | null,
  socket: AuthenticatedMobileSocket | undefined,
  options?: {
    setRoutePolicy?: (
      deviceId: string,
      connectionId: string,
      params: PairingSetRoutePolicyParams
    ) => Promise<PairingSetRoutePolicyResult>
  }
): PairingRpcContext | undefined {
  if (!socket || (!provider && !options?.setRoutePolicy)) {
    return undefined
  }
  const context = () => ({
    deviceId: socket.device.deviceId,
    connectionId: socket.connectionId,
    transport: socket.transport
  })
  return {
    getEndpoints: async (params) => {
      if (!provider) {
        return { v: 1, relay: null }
      }
      return await provider.getEndpoints(context(), params)
    },
    provisionRelay: async (params) => {
      if (!provider) {
        throw new Error('relay_unavailable')
      }
      return await provider.provisionRelay(context(), params)
    },
    ...(options?.setRoutePolicy
      ? {
          setRoutePolicy: (params) =>
            options.setRoutePolicy!(socket.device.deviceId, socket.connectionId, params)
        }
      : {})
  }
}

export type PairedDeviceContext = Pick<
  RpcDispatchStreamingOptions,
  | 'updateClientCapabilities'
  | 'deviceSelf'
  | 'mobileRelayHosts'
  | 'peerDesktops'
  | 'delegatedMobileDevices'
  | 'delegatedPhoneServerOffers'
  | 'pairingDirectEndpoints'
>
