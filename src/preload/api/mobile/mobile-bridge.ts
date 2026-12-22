import type {
  GatewayAllowanceRequestResult,
  GatewayServiceAccountResult,
  GatewayServiceAvailability
} from '../../../shared/gateway/gateway-service-account'
import type {
  FormerCloudGateway,
  GatewayLinkFailureReason
} from '../../../shared/gateway/gateway-link-v1'
import type {
  CloudGatewayInstallArgs,
  CloudGatewayInstallResult,
  CloudGatewayInstallStep
} from '../../../shared/gateway/cloud-gateway-install'
import { ipcRenderer } from 'electron'
import type { DesktopPairingNotification } from '../../../shared/remote-runtime/pairing/desktop-pairing-notification'
import type { MobileRelayStatusDetail } from '../../../shared/remote-runtime/relay/mobile-relay-status'
import type { MobilePairingConnectionMode } from '../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import type {
  PhoneLiveTransport,
  PhoneRoutePolicy
} from '../../../shared/remote-runtime/pairing/phone-route-policy'
import type { RuntimePairingReach } from '../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { MobileRelayMintFailure } from '../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import type { PreloadApi } from '../../api-types'

export const mobileApi = {
  canPair: true,
  listNetworkInterfaces: (): Promise<{
    interfaces: { name: string; address: string; hasDefaultRoute?: boolean }[]
  }> => ipcRenderer.invoke('mobile:listNetworkInterfaces'),

  getPairingQR: (args?: {
    address?: string
    connectionMode?: MobilePairingConnectionMode
    routePolicy?: PhoneRoutePolicy
    localFallback?: boolean
    lanCode?: boolean
    gatewayRoutes?: boolean
    rotate?: boolean
  }): Promise<
    | {
        available: false
        reason?: string
        guidance?: string
        relayFailure?: MobileRelayMintFailure
      }
    | {
        available: true
        qrDataUrl: string | null
        qrSize: number | null
        qrError?: 'encoding_failed'
        pairingUrl: string
        endpoint: string | null
        deviceId: string
        connectionMode: MobilePairingConnectionMode
        routePolicy?: PhoneRoutePolicy
        expiresAt: number | null
        lanCode?: string
        relayFailure?: MobileRelayMintFailure
      }
  > => ipcRenderer.invoke('mobile:getPairingQR', args),

  getWindowsFirewallStatus: (args?: { address?: string }) =>
    ipcRenderer.invoke('mobile:getWindowsFirewallStatus', args),

  repairWindowsFirewall: () => ipcRenderer.invoke('mobile:repairWindowsFirewall'),

  openWindowsNetworkSettings: () => ipcRenderer.invoke('mobile:openWindowsNetworkSettings'),

  getRuntimePairingUrl: (args?: {
    address?: string
    rotate?: boolean
    // Gate host-wide exposure on the chosen reach: a loopback address may front an SSH tunnel.
    reach?: RuntimePairingReach
  }): Promise<
    | { available: false; reason?: 'network_exposure_failed'; guidance?: string }
    | {
        available: true
        pairingUrl: string
        webClientUrl: string | null
        endpoint: string
        deviceId: string
        expiresAt: number | null
      }
  > => ipcRenderer.invoke('mobile:getRuntimePairingUrl', args),

  listDevices: (): Promise<{
    devices: {
      deviceId: string
      name: string
      pairedAt: number
      lastSeenAt: number
      usesLegacyEncryption?: boolean
      olderPairingMethod?: true
      canApproveOwnerBotExecution?: boolean
      ownerBotExecution?: boolean
      taskAccess?: boolean
      routePolicy?: PhoneRoutePolicy
      liveTransport?: PhoneLiveTransport
    }[]
  }> => ipcRenderer.invoke('mobile:listDevices'),

  setTaskAccess: (args: { deviceId: string; enabled: boolean }): Promise<{ saved: boolean }> =>
    ipcRenderer.invoke('mobile:setTaskAccess', args),

  setRoutePolicy: (args: {
    deviceId: string
    routePolicy: PhoneRoutePolicy
  }): Promise<{ saved: boolean }> => ipcRenderer.invoke('mobile:setRoutePolicy', args),

  installCloudGateway: (args: CloudGatewayInstallArgs): Promise<CloudGatewayInstallResult> =>
    ipcRenderer.invoke('mobile:installCloudGateway', args),

  onCloudGatewayInstallStep: (callback: (step: CloudGatewayInstallStep) => void): (() => void) => {
    const listener = (_event: unknown, step: CloudGatewayInstallStep): void => callback(step)
    ipcRenderer.on('mobile:cloudGatewayInstallStep', listener)
    return () => ipcRenderer.removeListener('mobile:cloudGatewayInstallStep', listener)
  },

  gatewayLink: (
    args:
      | { action: 'status' }
      | { action: 'join'; code: string; activate?: boolean }
      | { action: 'leave' }
      /** Removes or keeps a saved gateway, or disconnects the active one. */
      | { action: 'settle'; gatewayId: string; choice: 'remove' | 'keep' }
      /** Goes back to a saved gateway. */
      | { action: 'use'; gatewayId: string }
      | {
          action: 'public'
          enabled: boolean
          address?: string
          /** With `enabled: false`: forgets the saved address, disconnecting first when in use. */
          clear?: true
          /** With `enabled: true`: uses the saved address in place of the linked gateway. */
          replace?: true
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
          /** True when the gateway only carries this computer, at the address the owner entered. */
          open: boolean
        } | null
        publicAccess: boolean
        publicRelayConfigured: boolean
        offlineAlertsEnrolled: boolean
        /** The gateway address the owner entered for internet access. */
        publicUrl: string | null
        /** Cloud gateways this computer left and still has saved. */
        former: FormerCloudGateway[]
      }
    | { ok: false; message?: string; reason?: GatewayLinkFailureReason }
  > => ipcRenderer.invoke('mobile:gatewayLink', args),

  revokeDevice: (args: { deviceId: string }): Promise<{ revoked: boolean }> =>
    ipcRenderer.invoke('mobile:revokeDevice', args),

  listRuntimeAccessGrants: () => ipcRenderer.invoke('mobile:listRuntimeAccessGrants'),
  setOwnerBotExecution: (args: { deviceId: string; enabled: boolean }) =>
    ipcRenderer.invoke('mobile:setOwnerBotExecution', args),

  revokeRuntimeAccess: (args: { deviceId: string }): Promise<{ revoked: boolean }> =>
    ipcRenderer.invoke('mobile:revokeRuntimeAccess', args),

  getRelayStatus: (): Promise<MobileRelayStatusDetail> =>
    ipcRenderer.invoke('mobile:getRelayStatus'),

  gatewayServiceAccount: (args?: { trying: 'knotport' }): Promise<GatewayServiceAccountResult> =>
    ipcRenderer.invoke('mobile:gatewayServiceAccount', args),

  requestGatewayAllowance: (): Promise<GatewayAllowanceRequestResult> =>
    ipcRenderer.invoke('mobile:requestGatewayAllowance'),

  gatewayServiceAvailability: (): Promise<GatewayServiceAvailability> =>
    ipcRenderer.invoke('mobile:gatewayServiceAvailability'),

  setGatewayServiceKey: (args: {
    key: string | null
  }): Promise<{ saved: boolean; hasKey: boolean }> =>
    ipcRenderer.invoke('mobile:setGatewayServiceKey', args),

  hasGatewayServiceKey: (): Promise<{ hasKey: boolean }> =>
    ipcRenderer.invoke('mobile:hasGatewayServiceKey'),

  onRelayStatusChanged: (callback: (detail: MobileRelayStatusDetail) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, detail: MobileRelayStatusDetail) =>
      callback(detail)
    ipcRenderer.on('mobile:relayStatusChanged', listener)
    return () => ipcRenderer.removeListener('mobile:relayStatusChanged', listener)
  },

  onDevicesChanged: (callback: () => void): (() => void) => {
    const listener = () => callback()
    ipcRenderer.on('mobile:devicesChanged', listener)
    return () => ipcRenderer.removeListener('mobile:devicesChanged', listener)
  },

  consumePendingUnpairedDeviceAuthFailure: (): Promise<boolean> =>
    ipcRenderer.invoke('mobile:consumePendingUnpairedDeviceAuthFailure'),

  onUnpairedDeviceAuthFailure: (callback: () => void): (() => void) => {
    const listener = () => callback()
    ipcRenderer.on('mobile:unpairedDeviceAuthFailure', listener)
    return () => ipcRenderer.removeListener('mobile:unpairedDeviceAuthFailure', listener)
  },

  consumePendingPairingNotifications: (): Promise<DesktopPairingNotification[]> =>
    ipcRenderer.invoke('mobile:consumePendingPairingNotifications'),

  onPairingNotification: (callback: () => void): (() => void) => {
    const listener = () => callback()
    ipcRenderer.on('mobile:pairingNotification', listener)
    return () => ipcRenderer.removeListener('mobile:pairingNotification', listener)
  }
} satisfies PreloadApi['mobile']
