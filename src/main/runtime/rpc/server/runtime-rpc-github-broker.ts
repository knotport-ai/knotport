import {
  GitHubBrokerCommandError,
  runGithubBrokerCommand
} from '../../../security/github-broker-command'
import type { RpcRequest, RpcResponse } from '../core'
import { errorResponse, successResponse } from '../responses/rpc-response'
import type { RpcMessageContext } from '../transport'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { githubBrokerGrant } from '../../../security/github-broker-auth'

export async function handleGithubBrokerRpc(
  request: RpcRequest,
  runtime: Pick<KnotportRuntimeService, 'getRuntimeId'>,
  context?: RpcMessageContext
): Promise<RpcResponse> {
  const meta = { runtimeId: runtime.getRuntimeId() }
  try {
    const token = request.agentCapabilityToken ?? request.authToken
    const grant = githubBrokerGrant(token)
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
    if (grant && !githubBrokerGrant(token)) {
      throw new GitHubBrokerCommandError(
        'GitHub access ended before the command replied. Check its outcome before retrying.'
      )
    }
    return successResponse(request.id, meta, result)
  } catch (error) {
    const message =
      error instanceof GitHubBrokerCommandError ? error.message : 'The GitHub broker request failed'
    return errorResponse(request.id, meta, 'github_broker_refused', message)
  }
}
