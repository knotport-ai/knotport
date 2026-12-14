import type { z } from 'zod'
import type { ConversationCommandParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { recordMobileChatSend } from '../../../../../telemetry/mobile-client-telemetry'
import type { RpcContext } from '../../../core'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { structuredAgentSessionImmediatePermission } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import {
  ordinaryOwnerBuild,
  ordinaryOwnerToolMode
} from '../../../../../security/ordinary-owner-execution'
import {
  ensureStructuredHostInstalled,
  requireStructuredCapability,
  requireStructuredSessionHost,
  structuredCallerFor,
  verifiedOwnerChatAuthority
} from '../creation/structured-agent-session-gate'

/** A person's slash command runs as their send; the desktop composer counts it as one too. */
export async function runConversationCommandForClient(
  params: z.infer<typeof ConversationCommandParams>,
  ctx: RpcContext
) {
  requireStructuredCapability(ctx)
  await ensureStructuredHostInstalled(ctx)
  const host = requireStructuredSessionHost(ctx, params.envelope.sessionId)
  await host.revealSession(params.envelope.sessionId)
  const { sessionId } = params.envelope
  const record = host.deps.store.getRecord(sessionId)
  const ownerAuthority = verifiedOwnerChatAuthority(ctx)
  const currentOwner = () => {
    const active = host.deps.store.getRecord(sessionId)
    return Boolean(
      ownerAuthority?.() &&
      ordinaryOwnerBuild() &&
      active &&
      record &&
      active.provider === record.provider &&
      active.location.workspaceId === record.location.workspaceId &&
      active.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      active.location.wslDistro === null &&
      ordinaryOwnerToolMode(
        active.provider,
        active.permissionMode,
        structuredAgentSessionImmediatePermission(host.deps, active)
      )
    )
  }
  const result = await host.conversationCommand(structuredCallerFor(ctx), {
    ...params,
    userSend: true,
    ...(params.command === 'compact' && currentOwner()
      ? { ordinaryOwnerCurrent: currentOwner }
      : {})
  })
  recordMobileChatSend(ctx.clientKind, host.sessionAgent(params.envelope.sessionId), result)
  return result
}
