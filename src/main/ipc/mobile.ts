import {
  canApprovePairedOwnerExecution,
  pairedOwnerExecutionProof
} from '../security/paired-owner-execution'
import { usesLegacyE2EE } from '../runtime/rpc/server/pairing/device-sighting'
import type { IpcMainInvokeEvent } from 'electron'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import type { RuntimeAccessGrant } from '../../shared/remote-runtime/host-catalog/runtime-access-grants'
import type { MobilePairingConnectionMode } from '../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import type { RuntimePairingReach } from '../../shared/remote-runtime/pairing/runtime-pairing-reach'
import {
  isPairedMobileDevice,
  isSupersededMobileTokenRow,
  type DeviceEntry
} from '../runtime/rpc/server/pairing/device-entry'
import {
  requestMobilePairingOffer,
  requestRuntimePairingOffer
} from '../runtime/rpc/server/pairing/pairing-offer-requests'
import {
  getPairingNetworkInterfaces,
  type DefaultRouteInterfaceLookup,
  type NetworkInterface
} from '../runtime/rpc/server/pairing/network/pairing-network-interfaces'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import type { MobileRelayStatusDetail } from '../../shared/remote-runtime/relay/mobile-relay-status'
import {
  encodeMobilePairingQr,
  type MobilePairingQrResult
} from '../runtime/rpc/server/pairing/mobile-pairing-qr'
import { publishLanPairingCode } from '../runtime/rpc/server/pairing/lan-pairing-code-host'
import { formatLanPairingCode } from '../../shared/remote-runtime/pairing/lan-pairing-code'
import { usesOlderPairingMethod } from '../runtime/rpc/server/pairing/pairing-ticket-exchange'
import {
  MOBILE_PAIRING_OFFER_TTL_MS,
  RUNTIME_PAIRING_OFFER_TTL_MS
} from '../runtime/rpc/server/pairing/pairing-offer-expiry'
import { getWindowsDefaultRouteInterfaceNames } from '../runtime/rpc/server/pairing/network/windows-default-route-interfaces'
import {
  getWebSocketPort,
  inspectWindowsMobileFirewall,
  repairWindowsMobileFirewall,
  type WindowsMobileFirewallEnvironment
} from '../runtime/rpc/server/pairing/network/windows-mobile-firewall'

function toRuntimeAccessGrant(
  device: DeviceEntry,
  devices: readonly DeviceEntry[]
): RuntimeAccessGrant {
  return {
    deviceId: device.deviceId,
    name: device.name,
    createdAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt > 0 ? device.lastSeenAt : null,
    usesLegacyEncryption: usesLegacyE2EE(device),
    canApproveOwnerBotExecution: canApprovePairedOwnerExecution(device),
    ownerBotExecution: Boolean(pairedOwnerExecutionProof(device, device.credentialRevision ?? 0)),
    ...(usesOlderPairingMethod(device, devices) ? { olderPairingMethod: true as const } : {})
  }
}

export type MobileHandlerDependencies = {
  firewallEnvironment?: WindowsMobileFirewallEnvironment
  openWindowsNetworkSettings?: () => Promise<void>
  getRelayStatus?: () => MobileRelayStatusDetail
  consumePendingUnpairedDeviceAuthFailure?: (webContentsId: number) => boolean
  encodePairingQr?: (pairingUrl: string) => Promise<MobilePairingQrResult>
  getDefaultRouteInterfaceNames?: DefaultRouteInterfaceLookup
}

export function registerMobileHandlers(
  rpcServer: KnotportRuntimeRpcServer,
  dependencies: MobileHandlerDependencies,
  // Electron-free: knotportd registers these same channels for the local Tauri window.
  ipc: IpcHandleRegistrar
): void {
  const firewallEnvironment = dependencies.firewallEnvironment ?? {
    platform: process.platform,
    isPackaged: getAppEnvironment().isPackaged(),
    executablePath: process.execPath,
    systemRoot: process.env.SystemRoot
  }
  const getDefaultRouteInterfaceNames =
    dependencies.getDefaultRouteInterfaceNames ?? getWindowsDefaultRouteInterfaceNames
  ipc.handle(
    'mobile:listNetworkInterfaces',
    async (): Promise<{ interfaces: NetworkInterface[] }> => ({
      interfaces: await getPairingNetworkInterfaces(
        rpcServer.getNetworkExposureBindHost(),
        getDefaultRouteInterfaceNames
      )
    })
  )

  ipc.handle(
    'mobile:getPairingQR',
    async (
      _event,
      args?: {
        address?: string
        connectionMode?: MobilePairingConnectionMode
        rotate?: boolean
      }
    ) => {
      const offer = await requestMobilePairingOffer(
        rpcServer,
        {
          address: args?.address,
          connectionMode: args?.connectionMode,
          rotate: args?.rotate,
          offerTtlMs: MOBILE_PAIRING_OFFER_TTL_MS
        },
        getDefaultRouteInterfaceNames
      )
      if (!offer.available) {
        // Preserve relay mint failures instead of silently presenting a LAN offer under the Relay label.
        return {
          available: false as const,
          reason: offer.reason,
          guidance: offer.guidance,
          ...(offer.relayFailure ? { relayFailure: offer.relayFailure } : {})
        }
      }

      const qr = await (dependencies.encodePairingQr ?? encodeMobilePairingQr)(offer.pairingUrl)

      return {
        available: true as const,
        qrDataUrl: qr.ok ? qr.qrDataUrl : null,
        qrSize: qr.ok ? qr.qrSize : null,
        ...(!qr.ok ? { qrError: qr.reason } : {}),
        pairingUrl: offer.pairingUrl,
        endpoint: offer.endpoint,
        deviceId: offer.deviceId,
        connectionMode: offer.connectionMode,
        expiresAt: offer.offerExpiresAt,
        // The same offer, reachable by typing a short code on a phone on this network.
        lanCode: formatLanPairingCode(
          await publishLanPairingCode(offer.pairingUrl, offer.offerExpiresAt)
        )
      }
    }
  )

  ipc.handle(
    'mobile:getRuntimePairingUrl',
    async (_event, args?: { address?: string; rotate?: boolean; reach?: RuntimePairingReach }) => {
      const direct = await requestRuntimePairingOffer(
        rpcServer,
        {
          address: args?.address,
          rotate: args?.rotate,
          reach: args?.reach,
          offerTtlMs: RUNTIME_PAIRING_OFFER_TTL_MS
        },
        getDefaultRouteInterfaceNames
      )
      const offer = direct.available ? await rpcServer.withTestRelayInvite(direct) : direct
      if (!offer.available) {
        // Preserve actionable widening failure guidance rather than generic unavailability.
        return offer.reason === 'network_exposure_failed'
          ? { available: false as const, reason: offer.reason, guidance: offer.guidance }
          : { available: false as const }
      }

      return {
        available: true as const,
        pairingUrl: offer.pairingUrl,
        webClientUrl: offer.webClientUrl,
        endpoint: offer.endpoint,
        deviceId: offer.deviceId,
        expiresAt: offer.offerExpiresAt
      }
    }
  )

  ipc.handle('mobile:listDevices', () => {
    const registry = rpcServer.getDeviceRegistry()
    if (!registry) {
      return { devices: [] }
    }
    const all = registry.listDevices()
    return {
      devices: all
        .filter((d) => isPairedMobileDevice(d) && !isSupersededMobileTokenRow(d, all))
        .map((d) => ({
          deviceId: d.deviceId,
          name: d.name,
          pairedAt: d.pairedAt,
          lastSeenAt: d.lastSeenAt,
          canApproveOwnerBotExecution: canApprovePairedOwnerExecution(d),
          ownerBotExecution: Boolean(pairedOwnerExecutionProof(d, d.credentialRevision ?? 0)),
          usesLegacyEncryption: usesLegacyE2EE(d),
          taskAccess: d.gatewayGrant !== undefined,
          ...(usesOlderPairingMethod(d, all) ? { olderPairingMethod: true as const } : {})
        }))
    }
  })

  ipc.handle(
    'mobile:setTaskAccess',
    async (event, args?: { deviceId?: unknown; enabled?: unknown }) => {
      if (
        event.senderFrame !== event.sender.mainFrame ||
        typeof args?.deviceId !== 'string' ||
        typeof args.enabled !== 'boolean'
      ) {
        return { saved: false }
      }
      return { saved: await rpcServer.setGatewayTaskAccess(args.deviceId, args.enabled) }
    }
  )

  ipc.handle(
    'mobile:gatewayLink',
    async (
      event,
      args?: {
        action?: unknown
        code?: unknown
        activate?: unknown
        enabled?: unknown
        address?: unknown
        gatewayId?: unknown
        choice?: unknown
      }
    ) => {
      if (event.senderFrame !== event.sender.mainFrame) {
        return { ok: false }
      }
      if (args?.action === 'join') {
        return typeof args.code === 'string' && args.code.length <= 4096
          ? rpcServer.gatewayLink('gateway.admin.linkJoin', {
              code: args.code,
              ...(typeof args.activate === 'boolean' ? { activate: args.activate } : {})
            })
          : { ok: false }
      }
      if (args?.action === 'public') {
        return typeof args.enabled === 'boolean'
          ? rpcServer.gatewayLink('gateway.admin.linkPublic', {
              enabled: args.enabled,
              ...(typeof args.address === 'string' ? { address: args.address } : {})
            })
          : { ok: false }
      }
      if (args?.action === 'settle' || args?.action === 'use') {
        const { gatewayId, choice } = args
        if (typeof gatewayId !== 'string') {
          return { ok: false }
        }
        if (args.action === 'use') {
          return rpcServer.gatewayLink('gateway.admin.linkUse', { gatewayId })
        }
        return choice === 'remove' || choice === 'keep'
          ? rpcServer.gatewayLink('gateway.admin.linkSettle', { gatewayId, choice })
          : { ok: false }
      }
      return rpcServer.gatewayLink(
        args?.action === 'leave' ? 'gateway.admin.linkLeave' : 'gateway.admin.linkStatus',
        {}
      )
    }
  )

  ipc.handle(
    'mobile:installCloudGateway',
    async (
      event,
      args?: {
        targetId?: unknown
        activate?: unknown
        publicHost?: unknown
        password?: unknown
        sudoPassword?: unknown
      }
    ) => {
      if (event.senderFrame !== event.sender.mainFrame || typeof args?.targetId !== 'string') {
        return { ok: false, reason: 'failed' }
      }
      const { installCloudGatewayOnSshHost } =
        await import('../cloud-gateway/cloud-gateway-ssh-host')
      return installCloudGatewayOnSshHost({
        targetId: args.targetId,
        ...(typeof args.publicHost === 'string' ? { publicHost: args.publicHost } : {}),
        ...(typeof args.password === 'string' ? { password: args.password } : {}),
        ...(typeof args.sudoPassword === 'string' ? { sudoPassword: args.sudoPassword } : {}),
        progress: (step) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('mobile:cloudGatewayInstallStep', step)
          }
        },
        link: (code) =>
          rpcServer.gatewayLink('gateway.admin.linkJoin', {
            code,
            ...(typeof args.activate === 'boolean' ? { activate: args.activate } : {})
          })
      })
    }
  )

  ipc.handle('mobile:listRuntimeAccessGrants', () => {
    const registry = rpcServer.getDeviceRegistry()
    if (!registry) {
      return { grants: [] }
    }
    // Runtime links are bearer credentials immediately, so unconnected grants must remain revocable.
    const all = registry.listDevices({ fresh: true })
    return {
      grants: all
        // A relayed client's child is its desktop's to manage, and goes with that desktop's grant.
        .filter((d) => d.scope === 'runtime' && d.parentDeviceId === undefined)
        .sort((a, b) => b.pairedAt - a.pairedAt)
        .map((d) => toRuntimeAccessGrant(d, all))
    }
  })

  ipc.handle(
    'mobile:setOwnerBotExecution',
    (event, args?: { deviceId?: unknown; enabled?: unknown }) => {
      if (
        event.senderFrame !== event.sender.mainFrame ||
        typeof args?.deviceId !== 'string' ||
        typeof args.enabled !== 'boolean'
      ) {
        return { saved: false }
      }
      return {
        saved:
          rpcServer.getDeviceRegistry()?.setOwnerBotExecution(args.deviceId, args.enabled) ?? false
      }
    }
  )

  ipc.handle('mobile:revokeDevice', async (_event, args: { deviceId: string }) => {
    const registry = rpcServer.getDeviceRegistry()
    if (!registry) {
      return { revoked: false }
    }
    const revoked = await rpcServer.revokeMobileDevice(args.deviceId)
    if (
      !revoked &&
      registry.isReadable() &&
      !registry.listDevices({ fresh: true }).some((device) => device.deviceId === args.deviceId)
    ) {
      return { revoked: false, alreadyRevoked: true }
    }
    return { revoked }
  })

  ipc.handle('mobile:revokeRuntimeAccess', (_event, args: { deviceId: string }) => {
    const registry = rpcServer.getDeviceRegistry()
    if (!registry) {
      return { revoked: false }
    }
    const revoked = rpcServer.revokeRuntimeAccess(args.deviceId)
    if (
      !revoked &&
      registry.isReadable() &&
      !registry.listDevices({ fresh: true }).some((device) => device.deviceId === args.deviceId)
    ) {
      return { revoked: false, alreadyRevoked: true }
    }
    return { revoked }
  })

  ipc.handle('mobile:getWindowsFirewallStatus', (_event, args?: { address?: string }) => {
    const port = getWebSocketPort(rpcServer.getWebSocketEndpoint())
    return inspectWindowsMobileFirewall(port, args?.address, firewallEnvironment)
  })

  ipc.handle('mobile:repairWindowsFirewall', (event: IpcMainInvokeEvent) => {
    if (!isWindowRenderer(event)) {
      return { ok: false as const, reason: 'unsupported' as const }
    }
    // Firewall repair derives privileged inputs from runtime state, never renderer payloads.
    const port = getWebSocketPort(rpcServer.getWebSocketEndpoint())
    return repairWindowsMobileFirewall(port, firewallEnvironment)
  })

  ipc.handle('mobile:openWindowsNetworkSettings', async (event: IpcMainInvokeEvent) => {
    if (!isWindowRenderer(event) || firewallEnvironment.platform !== 'win32') {
      return false
    }
    const openSettings =
      dependencies.openWindowsNetworkSettings ??
      (async () => (await import('electron')).shell.openExternal('ms-settings:network-status'))
    await openSettings()
    return true
  })

  ipc.handle(
    'mobile:getRelayStatus',
    (): MobileRelayStatusDetail => dependencies.getRelayStatus?.() ?? { status: 'offline' }
  )
}

function isWindowRenderer(event: IpcMainInvokeEvent): boolean {
  return !event.sender.isDestroyed() && event.sender.getType() === 'window'
}
