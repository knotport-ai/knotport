import {
  GitHubBrokerCommandError,
  runGithubBrokerCommand
} from '../../../security/github-broker-command'
import type { RpcRequest, RpcResponse } from '../core'
import { errorResponse, successResponse } from '../responses/rpc-response'
import type { RpcMessageContext } from '../transport'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { liveBotOwnerGithubTurn } from '../../../security/github-bot-owner-turn'
import { githubBrokerGrant, githubBrokerPrincipal } from '../../../security/github-broker-auth'
import { GITHUB_BROKER_BOT_TURN_UNAVAILABLE } from '../../../../shared/security/github-broker-contract'

export async function handleGithubBrokerRpc(
  request: RpcRequest,
  runtime: Pick<KnotportRuntimeService, 'getRuntimeId'>,
  context?: RpcMessageContext
): Promise<RpcResponse> {
  const meta = { runtimeId: runtime.getRuntimeId() }
  try {
    const token = request.agentCapabilityToken ?? request.authToken
    const grant = githubBrokerGrant(token)
    const principal = grant?.principalKind === 'bot' ? githubBrokerPrincipal(token) : null
    const botTurn = principal ? liveBotOwnerGithubTurn(principal) : undefined
    if (grant?.principalKind === 'bot' && !botTurn) {
      throw new GitHubBrokerCommandError(GITHUB_BROKER_BOT_TURN_UNAVAILABLE)
    }
    const signals = [context?.signal, botTurn?.signal].filter(
      (signal): signal is AbortSignal => signal !== undefined
    )
    const replyByteStream = context?.replyByteStream
    const result = await runGithubBrokerCommand(
      token,
      request.params,
      signals.length ? AbortSignal.any(signals) : undefined,
      undefined,
      replyByteStream
        ? (chunks) =>
            replyByteStream(
              JSON.stringify(successResponse(request.id, meta, { format: 'byte-stream' })),
              chunks
            )
        : undefined,
      (checked) => liveBotOwnerGithubTurn(checked) === botTurn && botTurn !== undefined
    )
    const current = principal ? githubBrokerPrincipal(token) : null
    if (principal && (!current || liveBotOwnerGithubTurn(current) !== botTurn)) {
      throw new GitHubBrokerCommandError(
        'The Bot Home turn ended before GitHub replied. Check the result in the project chat before retrying.'
      )
    }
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
