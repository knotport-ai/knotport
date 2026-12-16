import type { IpcMainInvokeEvent } from 'electron'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'

export async function desktopGatewayApproval(
  runtime: KnotportRuntimeService,
  event: IpcMainInvokeEvent,
  params: unknown
) {
  const frame = event.senderFrame
  const { routeDesktopWorkerApproval } =
    await import('../runtime/gateway/gateway-desktop-worker-approval')
  const response = await routeDesktopWorkerApproval(
    runtime,
    params,
    () => !event.sender.isDestroyed() && frame === event.sender.mainFrame
  )
  if (response) {
    return response
  }
  if (event.sender.isDestroyed() || frame !== event.sender.mainFrame) {
    throw new Error('Runtime RPC sender changed before approval admission')
  }
  return undefined
}
