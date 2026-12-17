import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import type { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'

export function registerMobileGatewayHandlers(
  rpcServer: KnotportRuntimeRpcServer,
  ipc: IpcHandleRegistrar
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
              ...(typeof args.address === 'string' ? { address: args.address } : {})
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
}
