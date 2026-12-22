import type { IpcMainInvokeEvent } from 'electron'
import type {
  GatewayAllowanceRequestResult,
  GatewayServiceAccountResult,
  GatewayServiceAvailability
} from '../../shared/gateway/gateway-service-account'
import { KNOTPORT_GATEWAY_SERVICE } from '../../shared/gateway/gateway-service-address'
import { isPhoneRoutePolicy } from '../../shared/remote-runtime/pairing/phone-route-policy'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'

function isWindowRenderer(event: IpcMainInvokeEvent): boolean {
  return !event.sender.isDestroyed() && event.sender.getType() === 'window'
}

export function registerMobileGatewayHandlers(
  rpcServer: KnotportRuntimeRpcServer,
  ipc: IpcHandleRegistrar,
  options: {
    getGatewayServiceUrl?: () => string | null | undefined
    getUserDataPath?: () => string
  } = {}
): void {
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
    'mobile:setRoutePolicy',
    async (event, args?: { deviceId?: unknown; routePolicy?: unknown }) => {
      if (
        event.senderFrame !== event.sender.mainFrame ||
        typeof args?.deviceId !== 'string' ||
        !isPhoneRoutePolicy(args.routePolicy)
      ) {
        return { saved: false }
      }
      const updated = await rpcServer.setPhoneRoutePolicy(args.deviceId, args.routePolicy)
      return { saved: updated.saved }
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
        clear?: unknown
        replace?: unknown
        gatewayId?: unknown
        choice?: unknown
      }
    ) => {
      if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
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
              ...(typeof args.address === 'string' ? { address: args.address } : {}),
              ...(args.clear === true ? { clear: true as const } : {}),
              ...(args.replace === true ? { replace: true as const } : {})
            })
          : { ok: false }
      }
      if (args?.action === 'settle' || args?.action === 'use') {
        const { gatewayId, choice } = args
        if (typeof gatewayId !== 'string' || !gatewayId || gatewayId.length > 64) {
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
      if (
        !event.senderFrame ||
        event.senderFrame !== event.sender.mainFrame ||
        typeof args?.targetId !== 'string' ||
        !args.targetId ||
        args.targetId.length > 256 ||
        (args.activate !== undefined && typeof args.activate !== 'boolean') ||
        [args.password, args.sudoPassword, args.publicHost].some(
          (value) =>
            value !== undefined &&
            (typeof value !== 'string' || value.length > 4096 || /[\r\n\0]/.test(value))
        )
      ) {
        return { ok: false, reason: 'failed' }
      }
      const frame = event.senderFrame
      const current = () => !event.sender.isDestroyed() && event.sender.mainFrame === frame
      const { installCloudGatewayOnSshHost } =
        await import('../cloud-gateway/cloud-gateway-ssh-host')
      if (!current()) {
        return { ok: false, reason: 'failed' }
      }
      return installCloudGatewayOnSshHost({
        targetId: args.targetId,
        ...(typeof args.publicHost === 'string' ? { publicHost: args.publicHost } : {}),
        ...(typeof args.password === 'string' ? { password: args.password } : {}),
        ...(typeof args.sudoPassword === 'string' ? { sudoPassword: args.sudoPassword } : {}),
        progress: (step) => {
          if (current()) {
            event.sender.send('mobile:cloudGatewayInstallStep', step)
          }
        },
        link: (code) =>
          current()
            ? rpcServer.gatewayLink('gateway.admin.linkJoin', {
                code,
                ...(typeof args.activate === 'boolean' ? { activate: args.activate } : {})
              })
            : Promise.resolve({ ok: false })
      })
    }
  )

  ipc.handle(
    'mobile:gatewayServiceAccount',
    async (
      event: IpcMainInvokeEvent,
      args?: { trying?: unknown }
    ): Promise<GatewayServiceAccountResult> => {
      if (!isWindowRenderer(event)) {
        return { ok: false, reason: 'off' }
      }
      const { readGatewayServiceAccount } =
        await import('../runtime/gateway/gateway-service-account')
      const userDataPath = (options.getUserDataPath ?? getProfileUserDataPath)()
      const serviceUrl =
        args?.trying === KNOTPORT_GATEWAY_SERVICE
          ? KNOTPORT_GATEWAY_SERVICE
          : options.getGatewayServiceUrl?.()
      return readGatewayServiceAccount(serviceUrl, userDataPath, {
        keypair: rpcServer.getE2EEKeypair()
      })
    }
  )

  ipc.handle(
    'mobile:requestGatewayAllowance',
    async (event: IpcMainInvokeEvent): Promise<GatewayAllowanceRequestResult> => {
      if (!isWindowRenderer(event) || event.senderFrame !== event.sender.mainFrame) {
        return { ok: false, reason: 'off' }
      }
      const { requestGatewayAllowance } = await import('../runtime/gateway/gateway-service-account')
      const userDataPath = (options.getUserDataPath ?? getProfileUserDataPath)()
      return requestGatewayAllowance(options.getGatewayServiceUrl?.(), userDataPath, {
        keypair: rpcServer.getE2EEKeypair()
      })
    }
  )

  ipc.handle(
    'mobile:gatewayServiceAvailability',
    async (event: IpcMainInvokeEvent): Promise<GatewayServiceAvailability> => {
      if (!isWindowRenderer(event)) {
        return 'unknown'
      }
      const { readGatewayServiceAvailability } =
        await import('../runtime/gateway/gateway-service-availability')
      return readGatewayServiceAvailability((options.getUserDataPath ?? getProfileUserDataPath)())
    }
  )

  ipc.handle(
    'mobile:setGatewayServiceKey',
    async (
      event: IpcMainInvokeEvent,
      args?: { key?: unknown }
    ): Promise<{ saved: boolean; hasKey: boolean }> => {
      if (!isWindowRenderer(event) || event.senderFrame !== event.sender.mainFrame) {
        return { saved: false, hasKey: false }
      }
      const rawKey = args?.key
      if (rawKey !== null && rawKey !== undefined && typeof rawKey !== 'string') {
        return { saved: false, hasKey: false }
      }
      const { saveGatewayServiceKey } = await import('../runtime/gateway/gateway-service-key-store')
      const userDataPath = (options.getUserDataPath ?? getProfileUserDataPath)()
      return saveGatewayServiceKey(userDataPath, rawKey ?? null)
    }
  )

  ipc.handle(
    'mobile:hasGatewayServiceKey',
    async (event: IpcMainInvokeEvent): Promise<{ hasKey: boolean }> => {
      if (!isWindowRenderer(event)) {
        return { hasKey: false }
      }
      const { hasGatewayServiceKey } = await import('../runtime/gateway/gateway-service-key-store')
      const userDataPath = (options.getUserDataPath ?? getProfileUserDataPath)()
      return { hasKey: hasGatewayServiceKey(userDataPath) }
    }
  )
}
