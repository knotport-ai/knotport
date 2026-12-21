import {
  BOT_ATTACHMENT_DOWNLOAD_CAPABILITY,
  type PairedAttachmentGrantCheck
} from '../../../../shared/rpc-contract/bot-attachment-download'
import type { RpcResponse } from '../core'
import type { DeviceScope } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'

// Stamp proven scope (and per-connection capabilities) at transport boundary; status.get has no connection context.
export function injectDeviceScope(
  response: string,
  scope: DeviceScope,
  connectionCapabilities: readonly string[] = [],
  attachmentGrant?: PairedAttachmentGrantCheck
): string {
  try {
    const parsed = JSON.parse(response) as RpcResponse
    if (parsed.ok !== true || typeof parsed.result !== 'object' || parsed.result === null) {
      return response
    }
    const result = parsed.result as Record<string, unknown>
    result.deviceScope = scope
    const added =
      attachmentGrant && attachmentGrant() === undefined
        ? [...connectionCapabilities, BOT_ATTACHMENT_DOWNLOAD_CAPABILITY]
        : connectionCapabilities
    if (added.length > 0 && Array.isArray(result.capabilities)) {
      result.capabilities = [...result.capabilities, ...added]
    }
    return JSON.stringify(parsed)
  } catch {
    return response
  }
}

export function stampDeviceStatusReply(
  method: string,
  reply: (response: string) => boolean,
  device: { scope: DeviceScope; connectionCapabilities?: readonly string[] },
  attachmentGrant?: PairedAttachmentGrantCheck
): (response: string) => boolean {
  return method === 'status.get'
    ? (response) =>
        reply(
          injectDeviceScope(response, device.scope, device.connectionCapabilities, attachmentGrant)
        )
    : reply
}
