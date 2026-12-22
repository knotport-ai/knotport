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
import type { DesktopPairingNotification } from '../../../shared/remote-runtime/pairing/desktop-pairing-notification'
import type { MobileRelayStatusDetail } from '../../../shared/remote-runtime/relay/mobile-relay-status'
import type { MobilePairingConnectionMode } from '../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import type {
  PhoneLiveTransport,
  PhoneRoutePolicy
} from '../../../shared/remote-runtime/pairing/phone-route-policy'
import type { RuntimePairingReach } from '../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { MobileRelayMintFailure } from '../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import type { RuntimeAccessGrant } from '../../../shared/remote-runtime/host-catalog/runtime-access-grants'

export type MobileApi = {
  canPair?: boolean
  listNetworkInterfaces: () => Promise<{
    interfaces: { name: string; address: string; hasDefaultRoute?: boolean }[]
  }>
  getPairingQR: (args?: {
    address?: string
    connectionMode?: MobilePairingConnectionMode
    routePolicy?: PhoneRoutePolicy
    localFallback?: boolean
    lanCode?: boolean
    gatewayRoutes?: boolean
    rotate?: boolean
  }) => Promise<
    | {
        available: false
        reason?: string
        guidance?: string
        relayFailure?: MobileRelayMintFailure
      }
    | {
        available: true
        qrDataUrl: string | null
        /** Natural bitmap width and height in pixels. */
        qrSize: number | null
        qrError?: 'encoding_failed'
        pairingUrl: string
        /** Null when no direct address was advertised — the QR pairs over Relay alone. */
        endpoint: string | null
        deviceId: string
        connectionMode: MobilePairingConnectionMode
        routePolicy?: PhoneRoutePolicy
        /** Null when the code stays valid until scanned. */
        expiresAt: number | null
        lanCode?: string
        relayFailure?: MobileRelayMintFailure
      }
  >
  getWindowsFirewallStatus: (args?: { address?: string }) => Promise<
    | { supported: false }
    | {
        supported: true
        port: number
        ruleAllowed: boolean
        blockingRuleDetected: boolean
        privateFirewallEnabled: boolean
        networkCategory: 'private' | 'public' | 'domain' | 'unknown'
        inspectionAvailable: boolean
      }
  >
  repairWindowsFirewall: () => Promise<
    { ok: true } | { ok: false; reason: 'cancelled' | 'failed' | 'unsupported' }
  >
  openWindowsNetworkSettings: () => Promise<boolean>
  getRuntimePairingUrl: (args?: {
    address?: string
    rotate?: boolean
    reach?: RuntimePairingReach
  }) => Promise<
    | {
        available: false
        reason?: 'network_exposure_failed'
        guidance?: string
      }
    | {
        available: true
        pairingUrl: string
        webClientUrl: string | null
        endpoint: string
        deviceId: string
        expiresAt: number | null
      }
  >
  listDevices: () => Promise<{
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
  }>
  revokeDevice: (args: {
    deviceId: string
  }) => Promise<{ revoked: boolean; alreadyRevoked?: boolean }>
  listRuntimeAccessGrants: () => Promise<{ grants: RuntimeAccessGrant[] }>
  setTaskAccess: (args: { deviceId: string; enabled: boolean }) => Promise<{ saved: boolean }>
  setRoutePolicy?: (args: {
    deviceId: string
    routePolicy: PhoneRoutePolicy
  }) => Promise<{ saved: boolean }>
  /** Installs a cloud gateway on a saved SSH server and adds it to this computer. */
  installCloudGateway: (args: CloudGatewayInstallArgs) => Promise<CloudGatewayInstallResult>
  onCloudGatewayInstallStep: (callback: (step: CloudGatewayInstallStep) => void) => () => void
  /** Reads or changes this computer's link to a cloud gateway. */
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
  ) => Promise<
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
  >
  setOwnerBotExecution: (args: {
    deviceId: string
    enabled: boolean
  }) => Promise<{ saved: boolean }>
  revokeRuntimeAccess: (args: {
    deviceId: string
  }) => Promise<{ revoked: boolean; alreadyRevoked?: boolean }>
  getRelayStatus: () => Promise<MobileRelayStatusDetail>
  /**
   * The account's plan and usage at the gateway service saved in settings, or at Knotport Gateway
   * while the owner is turning it on and nothing is saved yet.
   */
  gatewayServiceAccount?: (args?: { trying: 'knotport' }) => Promise<GatewayServiceAccountResult>
  /** Asks the gateway service's operator for a larger allowance on this account. */
  requestGatewayAllowance?: () => Promise<GatewayAllowanceRequestResult>
  /** Whether Knotport Gateway is open for use yet, answered without contacting the gateway. */
  gatewayServiceAvailability?: () => Promise<GatewayServiceAvailability>
  /** Saves or clears the operator-issued `kgk_` key used by a self-hosted gateway service. */
  setGatewayServiceKey?: (args: {
    key: string | null
  }) => Promise<{ saved: boolean; hasKey: boolean }>
  /** Reports whether an operator gateway key (`kgk_`) is stored for a self-hosted gateway service. */
  hasGatewayServiceKey?: () => Promise<{ hasKey: boolean }>
  onRelayStatusChanged: (callback: (detail: MobileRelayStatusDetail) => void) => () => void
  /** Fires when a paired phone or runtime grant changes so open lists can refetch. */
  onDevicesChanged: (callback: () => void) => () => void
  consumePendingUnpairedDeviceAuthFailure?: () => Promise<boolean>
  /** Fires (throttled, once per session) when an unpaired phone repeatedly fails direct-transport auth. */
  onUnpairedDeviceAuthFailure?: (callback: () => void) => () => void
  consumePendingPairingNotifications?: () => Promise<DesktopPairingNotification[]>
  /** Fires when a CLI-minted pairing offer is created or a newly paired device connects for the first time. */
  onPairingNotification?: (callback: () => void) => () => void
}
