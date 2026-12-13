import {
  GitHubBrokerCommandError,
  runGithubBrokerCommand
} from '../../../security/github-broker-command'
import type { RpcRequest, RpcResponse } from '../core'
import { errorResponse, successResponse } from '../responses/rpc-response'
import type { RpcMessageContext } from '../transport'

export async function handleGithubBrokerRpc(
  request: RpcRequest,
  runtimeId: string,
  context?: RpcMessageContext
): Promise<RpcResponse> {
  const meta = { runtimeId }
  try {
    const token = request.agentCapabilityToken ?? request.authToken
    const replyByteStream = context?.replyByteStream
    const result = await runGithubBrokerCommand(
      token,
      request.params,
      context?.signal,
      undefined,
      replyByteStream
        ? (chunks) =>
            replyByteStream(
              JSON.stringify(successResponse(request.id, meta, { format: 'byte-stream' })),
              chunks
            )
        : undefined
    )
    return successResponse(request.id, meta, result)
  } catch (error) {
    const message =
      error instanceof GitHubBrokerCommandError ? error.message : 'The GitHub broker request failed'
    return errorResponse(request.id, meta, 'github_broker_refused', message)
  }
}
