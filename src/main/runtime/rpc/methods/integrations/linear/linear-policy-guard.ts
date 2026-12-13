import type { ContextOperation } from '../../../../../../shared/context-adapters/types'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../../../bots/bot-look-around-policy'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../../bots/bot-of-caller'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from '../../../../../context-adapters/live-connector-policy-gate'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../../../core'

/** Enforces the 4-pill Linear connector policy and look-around read-only bounds for Bot/agent callers. */
export function enforceLinearPolicy(
  context: RpcContext,
  operation: ContextOperation,
  actionKind: string,
  callerSessionId?: string,
  payload?: Record<string, unknown>
): void {
  if (context.agentBrokerChannel === true && !context.agentPrincipal) {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }

  const resolvedSessionId =
    context.agentPrincipal?.sessionId ??
    sessionCallerOf(context.orchestrationCaller)?.sessionId ??
    callerSessionId

  if (operation === 'write' && resolvedSessionId) {
    if (context.runtime.lookAround?.botOfTidyUp?.(resolvedSessionId)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
    if (context.runtime.lookAround?.botOfLook?.(resolvedSessionId)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
  }

  const bot =
    context.agentPrincipal !== undefined
      ? { id: context.agentPrincipal.botId }
      : resolvedSessionId && context.runtime.bots && context.runtime.lookAround
        ? botOfCaller(context.runtime, resolvedSessionId, context.pairedDeviceId)
        : null

  if (!bot) {
    return
  }

  try {
    enforceLiveConnectorPermission({
      botId: bot.id,
      connector: 'linear',
      operation,
      actionKind,
      actsFor: context.agentPrincipal?.actsFor ?? 'owner',
      tainted: context.agentPrincipal?.tainted === true,
      legacyAllowed: true,
      payload
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      throw new InvalidArgumentError(error.message)
    }
    throw error
  }
}
