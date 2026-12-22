import { ipcMain } from 'electron'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import type { DesktopPairingNotification } from '../../shared/remote-runtime/pairing/desktop-pairing-notification'
import type { MobileRelayStatusDetail } from '../../shared/remote-runtime/relay/mobile-relay-status'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'

export const LAZY_MOBILE_CHANNELS = [
  'mobile:listNetworkInterfaces',
  'mobile:getPairingQR',
  'mobile:getRuntimePairingUrl',
  'mobile:listDevices',
  'mobile:listRuntimeAccessGrants',
  'mobile:setOwnerBotExecution',
  'mobile:setTaskAccess',
  'mobile:setRoutePolicy',
  'mobile:gatewayLink',
  'mobile:installCloudGateway',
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

export function registerLazyMobileHandlers(
  rpcServer: KnotportRuntimeRpcServer,
  dependencies: {
    getRelayStatus: () => MobileRelayStatusDetail
    getGatewayServiceUrl?: () => string | null | undefined
    consumePendingUnpairedDeviceAuthFailure: (webContentsId: number) => boolean
    consumePendingPairingNotifications: (webContentsId: number) => DesktopPairingNotification[]
  }
): void {
  ipcMain.handle('mobile:consumePendingUnpairedDeviceAuthFailure', (event) => {
    if (event.sender.isDestroyed() || event.sender.getType() !== 'window') {
      return false
    }
    return dependencies.consumePendingUnpairedDeviceAuthFailure(event.sender.id)
  })
  ipcMain.handle('mobile:consumePendingPairingNotifications', (event) => {
    if (event.sender.isDestroyed() || event.sender.getType() !== 'window') {
      return []
    }
    return dependencies.consumePendingPairingNotifications(event.sender.id)
  })
  registerLazyIpcHandleGroup(LAZY_MOBILE_CHANNELS, async (ipc) => {
    const { registerMobileHandlers } = await import('./mobile')
    registerMobileHandlers(
      rpcServer,
      {
        getRelayStatus: dependencies.getRelayStatus,
        getGatewayServiceUrl: dependencies.getGatewayServiceUrl
      },
      ipc
    )
  })
}
