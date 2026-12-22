// Phone pairing channels for the local Tauri window: knotportd owns pairing, so it answers the same
// `mobile:*` channels Electron's main does, from the same handler module.
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { KnotportRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { KnotportdRelay } from '../knotportd-relay'
import type { DesktopIpcHost } from './desktop-ipc-host'

export const MOBILE_CHANNELS = [
  'mobile:listNetworkInterfaces',
  'mobile:getPairingQR',
  'mobile:getRuntimePairingUrl',
  'mobile:listDevices',
  'mobile:listRuntimeAccessGrants',
  'mobile:revokeDevice',
  'mobile:revokeRuntimeAccess',
  'mobile:getWindowsFirewallStatus',
  'mobile:repairWindowsFirewall',
  'mobile:openWindowsNetworkSettings',
  'mobile:getRelayStatus',
  'mobile:gatewayServiceAccount',
  'mobile:requestGatewayAllowance',
  'mobile:gatewayServiceAvailability',
  'mobile:setGatewayServiceKey',
  'mobile:hasGatewayServiceKey'
] as const

export function registerKnotportdDesktopMobileChannels(
  host: DesktopIpcHost,
  rpc: KnotportRuntimeRpcServer,
  relay: Pick<KnotportdRelay, 'status' | 'onStatus' | 'gatewayServiceUrl'>
): void {
  const getRelayStatus = () => relay.status?.() ?? { status: 'offline' as const }
  const getGatewayServiceUrl = () => relay.gatewayServiceUrl?.()
  const getUserDataPath = () => getAppEnvironment().getPath('userData')
  host.handleLazy(MOBILE_CHANNELS, async (ipc) => {
    const { registerMobileHandlers } = await import('../../ipc/mobile')
    registerMobileHandlers(rpc, { getRelayStatus, getGatewayServiceUrl, getUserDataPath }, ipc)
  })
  // The window drains these itself; knotportd shows no notifications of its own.
  host.handle('mobile:consumePendingUnpairedDeviceAuthFailure', () => false)
  host.handle('mobile:consumePendingPairingNotifications', () => [])
  relay.onStatus?.((detail) => host.broadcast('mobile:relayStatusChanged', detail))
  rpc.setOnPairedDevicesChanged(() => host.broadcast('mobile:devicesChanged'))
}
