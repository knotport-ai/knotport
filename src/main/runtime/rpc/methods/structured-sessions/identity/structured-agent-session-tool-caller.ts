import {
  BOT_TOOLS_TOKEN_ENV,
  KNOTPORT_AGENT_SESSION_ID_ENV
} from '../../../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../../../../../shared/security/agent-capability-env'
import { ToolCallerParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { botToolRelay } from '../../../../../bots/tool-relay/bot-tool-relay'
import { verifySessionCapabilityToken } from '../../../../../security/session-capability-token'
import { sharedToolProcessCaller } from '../../../../agent-session/environment/shared-tool-process-callers'
import { defineMethod } from '../../../core'
import { isLocalCliRpcCaller } from '../../../callers/rpc-caller-identity'

export const STRUCTURED_AGENT_SESSION_TOOL_CALLER_METHODS = [
  defineMethod({
    // A tool in a process several chats share trades its session's token for that chat's identity.
    name: 'agentSession.toolCaller',
    permission: 'workspace',
    share: 'not-shared',
    params: ToolCallerParams,
    handler: async (params, ctx): Promise<{ env: Readonly<Record<string, string>> | null }> => {
      // Only this host's own CLI runs in the tool process that holds the token.
      if (!isLocalCliRpcCaller(ctx.caller)) {
        throw new Error('forbidden')
      }
      const resolved = sharedToolProcessCaller(params.token)
      if (resolved && ctx.agentPrincipal) {
        // Prevent cross-session or cross-bot token trades on the agent broker channel.
        const resolvedSessionId = resolved[KNOTPORT_AGENT_SESSION_ID_ENV]?.trim()
        if (!resolvedSessionId || resolvedSessionId !== ctx.agentPrincipal.sessionId) {
          throw new Error('forbidden')
        }
        const resolvedBotToken = resolved[BOT_TOOLS_TOKEN_ENV]?.trim()
        const resolvedBotId = resolvedBotToken ? botToolRelay.botOf(resolvedBotToken) : null
        if (resolvedBotId !== null && resolvedBotId !== ctx.agentPrincipal.botId) {
          throw new Error('forbidden')
        }
        const resolvedCapToken = resolved[AGENT_CAPABILITY_TOKEN_ENV]?.trim()
        if (resolvedCapToken) {
          const verified = verifySessionCapabilityToken(resolvedCapToken)
          if (
            !verified.ok ||
            verified.payload.botId !== ctx.agentPrincipal.botId ||
            verified.payload.sessionId !== ctx.agentPrincipal.sessionId
          ) {
            throw new Error('forbidden')
          }
        }
      }
      return { env: resolved }
    }
  })
]
