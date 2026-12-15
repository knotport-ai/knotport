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
    async (event, args?: { action?: unknown; code?: unknown; enabled?: unknown }) => {
      if (event.senderFrame !== event.sender.mainFrame) {
        return { ok: false }
      }
      if (args?.action === 'join') {
        return typeof args.code === 'string' && args.code.length <= 4096
          ? rpcServer.gatewayLink('gateway.admin.linkJoin', { code: args.code })
          : { ok: false }
      }
      if (args?.action === 'public') {
        return typeof args.enabled === 'boolean'
          ? rpcServer.gatewayLink('gateway.admin.linkPublic', { enabled: args.enabled })
          : { ok: false }
      }
      return rpcServer.gatewayLink(
        args?.action === 'leave' ? 'gateway.admin.linkLeave' : 'gateway.admin.linkStatus',
        {}
      )
    }
  )
}
