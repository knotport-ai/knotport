import { STRUCTURED_AGENT_SESSION_RENDERER_CLIENT_CAPABILITIES } from '../../../shared/agent-session/capabilities/structured-agent-session-renderer-client-capabilities'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import { readBotFailure } from '../../../shared/bots/bot-failure-copy'
import type { RpcDispatcher } from '../rpc/dispatcher'
import { DESKTOP_RPC_CALLER } from '../rpc/callers/rpc-caller-identity'
import type { GatewayCommandEffect } from './gateway-command-authority'

export type EffectContext = Parameters<GatewayCommandEffect>[1]

export async function dispatchGatewayAction(
  dispatcher: RpcDispatcher,
  context: EffectContext,
  method: string,
  params: unknown
) {
  const { actor, channel, operationId } = context
  const desktop = channel === 'desktop'
  let admissionFailure: 'refused' | 'expired' | undefined
  const guard = () => {
    const blocked = context.admit()
    if (blocked) {
      admissionFailure = blocked
      throw new GatewayAdmissionError(blocked)
    }
  }
  const response = await dispatcher.dispatch(
    {
      id: operationId,
      authToken: 'local-gateway',
      method,
      params,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationRequestId: operationId
    },
    {
      caller: desktop ? DESKTOP_RPC_CALLER : { kind: 'paired-device', deviceId: actor.deviceId },
      clientKind: desktop ? 'runtime' : 'mobile',
      pairedDeviceId: desktop ? undefined : actor.deviceId,
      authenticatedCallerFingerprint: actor.deviceId,
      clientCapabilities: STRUCTURED_AGENT_SESSION_RENDERER_CLIENT_CAPABILITIES,
      gatewayCommand: { actor, beforeEffect: guard },
      beforeInvoke: guard
    }
  )
  return { ...response, admissionFailure }
}

export class GatewayAdmissionError extends Error {
  constructor(readonly status: 'refused' | 'expired') {
    super('Gateway command admission ended')
  }
}

export function requireCurrentAdmission(context: EffectContext): void {
  const blocked = context.admit()
  if (blocked) {
    throw new GatewayAdmissionError(blocked)
  }
}

export function isConflict(code: string): boolean {
  return [
    'answer_conflict',
    'approval_not_open',
    'dispatch_inactive',
    'agent_session_already_resolved',
    'agent_session_item_revision_stale',
    'item_changed'
  ].includes(code)
}

/** Why Knotport itself started nothing: the answer is known to have had no effect. */
export const isBotFailure = (data: unknown): boolean =>
  typeof data === 'object' &&
  data !== null &&
  'botFailure' in data &&
  readBotFailure(data.botFailure) !== null

export function effectFree(data: unknown): boolean {
  return (
    !!data && typeof data === 'object' && 'effectsApplied' in data && data.effectsApplied === false
  )
}
