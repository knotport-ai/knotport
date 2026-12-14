import { chatAsksNoApprovals } from '../../../shared/agent-launch/permissions/agent-chat-permission-support'
import {
  claimedOrdinaryOwnerChild,
  withOrdinaryOwnerControl
} from '../../security/ordinary-owner-execution'
import { authorizeOrdinaryProviderInput } from '../../security/ordinary-provider-input'
import type { StructuredAgentSessionAdapter as SessionAdapter } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AcpStructuredSession } from './acp-structured-session-contract'
import { acpRunningPermission } from '../options/acp-live-permission-mode'
type DispatchInput = Parameters<SessionAdapter['dispatch']>[0]
export function dispatchAcpPrompt(
  session: AcpStructuredSession,
  input: DispatchInput,
  prompt: Parameters<AcpStructuredSession['turns']['dispatch']>[0]['prompt'],
  mail: boolean,
  now: () => number
) {
  const { sessionId, fence } = input
  const ordinary = claimedOrdinaryOwnerChild(sessionId, fence)
  if (ordinary) {
    if (
      !chatAsksNoApprovals(session.spec.agent) &&
      acpRunningPermission(session) !== 'full-access'
    ) {
      throw new Error('The ACP provider has not confirmed Full access')
    }
    authorizeOrdinaryProviderInput(ordinary, input.clientMessageId, prompt)
  }
  return session.turns.dispatch(
    {
      clientMessageId: input.clientMessageId,
      prompt,
      requestedAt: input.requestedAt ?? now()
    },
    mail ? 'mail' : input.body.from === undefined ? 'steer' : 'cancel'
  )
}
export function authorizedModelCommand(
  input: DispatchInput,
  command: ((value: string) => Promise<void>) | undefined
) {
  const { sessionId, fence } = input
  return command
    ? (value: string) =>
        withOrdinaryOwnerControl(sessionId, fence, input.clientMessageId, 'model-selection', () =>
          command(value)
        )
    : undefined
}
