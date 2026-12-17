import { rememberExplicitAgent } from '../../../../../bots/bot-explicit-agent'
import { SHARE_BY_ENVELOPE_SESSION } from '../../../../../../shared/bots/bot-share-rpc-methods'
import { defineMethod } from '../../../core'
import { clientReadsOptionsWithoutModel } from '../structured-agent-session-policy'
import {
  requireStructuredAgentAudience,
  requireStructuredSessionHost as requireSessionHost,
  structuredCallerFor as callerFor
} from '../creation/structured-agent-session-gate'
import {
  RespondParams,
  SetOptionParams,
  SwitchProviderParams
} from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-continue-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-rename-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-queued-edit-params'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { refuse } from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { RespondToQuestionParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-question-params'

import {
  idleSwitchCallerAllowed,
  idleSwitchPersonalChat,
  isOwnerBotHome
} from './structured-agent-session-idle-switch-admission'
import { requestStructuredAgentSessionSwitch } from './structured-agent-session-switch-request'

export const STRUCTURED_AGENT_SESSION_PROMPT_RESPONSE_METHODS = [
  defineMethod({
    name: 'agentSession.respondToApproval',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: RespondParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).respondToPrompt(callerFor(ctx), {
        ...params,
        beforeCommit: ctx.gatewayCommand?.beforeEffect,
        kind: 'approval'
      })
  }),
  defineMethod({
    name: 'agentSession.respondToQuestion',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: RespondToQuestionParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).respondToPrompt(callerFor(ctx), {
        ...params,
        beforeCommit: ctx.gatewayCommand?.beforeEffect,
        kind: 'question'
      })
  }),
  defineMethod({
    name: 'agentSession.setOption',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: SetOptionParams,
    handler: async (params, ctx) =>
      requireSessionHost(ctx, params.envelope.sessionId).setOption(
        { ...callerFor(ctx), readsOptionsWithoutModel: clientReadsOptionsWithoutModel(ctx) },
        params
      )
  }),
  defineMethod({
    name: 'agentSession.switchProvider',
    permission: 'workspace',
    share: SHARE_BY_ENVELOPE_SESSION,
    params: SwitchProviderParams,
    handler: async (params, ctx) => {
      const host = requireSessionHost(ctx, params.envelope.sessionId)
      requireStructuredAgentAudience(ctx, params.agent)
      const idleOnly = params.idleOnly === true
      if (idleOnly ? !idleSwitchCallerAllowed(ctx) : !isAgentSessionProviderSwitchReleased()) {
        return {
          ok: false as const,
          refusal: refuse(
            'structured_agent_session_unsupported',
            { reason: 'hostUnsupported' },
            'This host does not switch agents in a chat.'
          )
        }
      }
      const { runtime } = ctx
      const { sessionId } = params.envelope
      const record = host.deps.store.getRecord(sessionId)
      if (idleOnly && record && !idleSwitchPersonalChat(runtime, record)) {
        return {
          ok: false as const,
          refusal: refuse(
            'structured_agent_session_unsupported',
            { reason: 'hostUnsupported' },
            'Switching is available in local personal chats.'
          )
        }
      }
      // Only the owner's Bot Home stages behind its work; any other chat still refuses while busy.
      const whenBusy = idleOnly && isOwnerBotHome(runtime, sessionId) ? params.whenBusy : undefined
      const { whenBusy: _asked, ...request } = params
      const result = await requestStructuredAgentSessionSwitch(runtime, host, callerFor(ctx), {
        ...request,
        ...(whenBusy ? { whenBusy } : {})
      })
      if (result.ok) {
        rememberExplicitAgent(runtime, sessionId, params.agent)
      }
      return result
    }
  })
]
