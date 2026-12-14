import { parseRuntimeClientCapabilities } from '../callers/runtime-client-capabilities'
import type { RpcRequest } from '../core'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { RpcBinarySender } from '../transports/rpc-binary-sender'
import type { OpenedBinaryChannel } from './runtime-binary-channels'
import {
  isBinaryChannelNumber,
  RUNTIME_BINARY_CHANNELS_CAPABILITY
} from '../../../../shared/remote-runtime/protocol/runtime-binary-channel'
import type { RuntimeBinaryChannels } from './runtime-binary-channels'
export function openRequestBinaryChannel(
  binaryChannels: RuntimeBinaryChannels,
  request: RpcRequest,
  socketConnectionId: string | undefined,
  authenticatedSocket: AuthenticatedMobileSocket | undefined,
  sendBinary: RpcBinarySender
): OpenedBinaryChannel | { error: string } | null {
  if (request.binaryChannel === undefined) {
    return null
  }
  if (
    !socketConnectionId ||
    !authenticatedSocket?.clientCapabilities.includes(RUNTIME_BINARY_CHANNELS_CAPABILITY)
  ) {
    return { error: 'Binary channels are not available on this connection.' }
  }
  if (!isBinaryChannelNumber(request.binaryChannel)) {
    return { error: 'Binary channel must be an integer from 1 to 2^32-1.' }
  }
  // Its own socket declared the stream's capabilities; without them it reads by this socket's.
  const capabilities = Array.isArray(request.binaryChannelCapabilities)
    ? parseRuntimeClientCapabilities(request.binaryChannelCapabilities)
    : authenticatedSocket.clientCapabilities
  return binaryChannels.open(socketConnectionId, request.binaryChannel, sendBinary, capabilities)
}
