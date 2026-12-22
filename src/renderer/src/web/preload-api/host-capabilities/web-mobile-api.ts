import type { PreloadApi } from '../../../../../preload/api-types'
import { noopUnsubscribe } from '../web-storage'

export function createWebMobileApi(): Partial<PreloadApi> {
  return {
    mobile: {
      canPair: false,
      listNetworkInterfaces: () => Promise.resolve({ interfaces: [] }),
      getPairingQR: () => Promise.resolve({ available: false }),
      getWindowsFirewallStatus: () => Promise.resolve({ supported: false }),
      repairWindowsFirewall: () => Promise.resolve({ ok: false, reason: 'unsupported' }),
      openWindowsNetworkSettings: () => Promise.resolve(false),
      getRuntimePairingUrl: () => Promise.resolve({ available: false }),
      listDevices: () => Promise.resolve({ devices: [] }),
      revokeDevice: () => Promise.resolve({ revoked: false }),
      listRuntimeAccessGrants: () => Promise.resolve({ grants: [] }),
      setOwnerBotExecution: () => Promise.resolve({ saved: false }),
      setTaskAccess: () => Promise.resolve({ saved: false }),
      setRoutePolicy: () => Promise.resolve({ saved: false }),
      installCloudGateway: () => Promise.resolve({ ok: false as const, reason: 'failed' as const }),
      onCloudGatewayInstallStep: () => noopUnsubscribe,
      gatewayLink: () => Promise.resolve({ ok: false as const }),
      revokeRuntimeAccess: () => Promise.resolve({ revoked: false }),
      getRelayStatus: () => Promise.resolve({ status: 'offline' as const }),
      gatewayServiceAccount: () => Promise.resolve({ ok: false as const, reason: 'off' as const }),
      requestGatewayAllowance: () =>
        Promise.resolve({ ok: false as const, reason: 'off' as const }),
      gatewayServiceAvailability: () => Promise.resolve('unknown' as const),
      setGatewayServiceKey: () => Promise.resolve({ saved: false, hasKey: false }),
      hasGatewayServiceKey: () => Promise.resolve({ hasKey: false }),
      onRelayStatusChanged: () => noopUnsubscribe,
      onDevicesChanged: () => noopUnsubscribe,
      consumePendingUnpairedDeviceAuthFailure: () => Promise.resolve(false),
      onUnpairedDeviceAuthFailure: () => noopUnsubscribe,
      consumePendingPairingNotifications: () => Promise.resolve([]),
      onPairingNotification: () => noopUnsubscribe
    }
  }
}
