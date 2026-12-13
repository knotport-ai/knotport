// One in-place agent switch as a client or the bot settings ask it: the target's account is resolved at
// the host, and Stop and switch ends the running turn only once the switch is staged behind it.
import type { AgentSessionMutationEnvelope } from '../../../../../../shared/agent-session/agent-session-wire'
import { structuredAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { StructuredAgentId } from '../../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { agentSessionRefusalError } from '../../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionCaller } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import { mintAgentSessionOperationId } from '../../../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { structuredAgentChatProgramInstalled } from '../../../../agent-session/launch/structured-agent-availability'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'

type SwitchRuntime = Pick<KnotportRuntimeService, 'resolveStructuredAgentAccountHome'> &
  Parameters<typeof structuredAgentChatProgramInstalled>[1]

export type StructuredAgentSessionSwitchRequest = {
  envelope: AgentSessionMutationEnvelope
  agent: StructuredAgentId
  options?: Readonly<Record<string, string>>
  permissionMode?: string
  idleOnly?: true
  whenBusy?: 'after-turn' | 'stop'
}

export async function requestStructuredAgentSessionSwitch(
  runtime: SwitchRuntime,
  host: Pick<StructuredAgentSessionHost, 'deps' | 'mutations' | 'cancel'>,
  caller: StructuredAgentSessionCaller,
  params: StructuredAgentSessionSwitchRequest
) {
  const { sessionId } = params.envelope
  const record = host.deps.store.getRecord(sessionId)
  const worktree = record ? `id:${record.location.workspaceId}` : ''
  const switched = await host.mutations.switchProvider(caller, {
    ...params,
    accountHome: async (permissionMode) => {
      if (params.idleOnly && !(await structuredAgentChatProgramInstalled(params.agent, runtime))) {
        throw agentSessionRefusalError(
          'structured_agent_session_unsupported',
          { reason: 'hostUnsupported' },
          'The selected agent is unavailable for native chat.'
        )
      }
      return runtime.resolveStructuredAgentAccountHome(params.agent, 'launch', {
        worktree,
        location: record?.location ?? null,
        launchDirectory: record?.launchDirectory,
        ...(params.idleOnly ? { permissionMode } : {})
      })
    }
  })
  // Staged first, so the stopped turn's end is what commits it and no queued send runs in between.
  if (params.whenBusy === 'stop' && switched.ok && switched.value.applied === 'pending') {
    await stopTurnForSwitch(host, caller, sessionId)
  }
  return switched
}

async function stopTurnForSwitch(
  host: Pick<StructuredAgentSessionHost, 'deps' | 'cancel'>,
  caller: StructuredAgentSessionCaller,
  sessionId: string
): Promise<void> {
  const fence = host.deps.store.getRecord(sessionId)?.lease.runtimeFence
  if (fence === undefined) {
    return
  }
  await host.cancel(caller, {
    envelope: {
      sessionId,
      clientOperationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence: fence,
      payloadFingerprint: structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.cancel',
        sessionId,
        fields: {}
      })
    }
  })
}
