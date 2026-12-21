import type { AgentSessionHistoryPage } from '../../../../../../shared/agent-session/agent-session-wire'
import { pairedAttachmentHistory } from '../../bots-attachments-owner'
import { AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY } from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { isKnotportSessionId } from '../../../../../../shared/agent-session/identity/knotport-session-address'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { findLinkForSession } from '../../../../../external-conversations/external-conversation-links'
import { resolveKnotportSessionParty } from '../../../../orchestration/addressing/orchestration-party'
import { isAgentRpcCaller } from '../../../callers/rpc-caller-identity'

import type { AgentSessionExecutionLocation } from '../../../../../../shared/agent-session/lifecycle/agent-session-record'
import type { RpcContext } from '../../../core'
import { IDLE_PERSONAL_CHAT_SWITCH_RELEASED } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-idle-switch-release'

export function idleSwitchCallerAllowed(ctx: RpcContext): boolean {
  if (
    !IDLE_PERSONAL_CHAT_SWITCH_RELEASED ||
    ctx.clientCapabilities?.includes(AGENT_SESSION_IDLE_SWITCH_PROVIDER_CAPABILITY) !== true ||
    ctx.plugin ||
    ctx.agentPrincipal ||
    ctx.orchestrationCaller !== undefined
  ) {
    return false
  }
  if (ctx.caller?.kind === 'desktop') {
    return !ctx.callerScope || ctx.callerScope.kind === 'owner'
  }
  if (ctx.caller?.kind !== 'paired-device' || isAgentRpcCaller(ctx.caller)) {
    return false
  }
  if (ctx.clientKind === 'mobile') {
    return ctx.callerScope?.kind === 'mobile'
  }
  return (
    ctx.clientKind === 'runtime' &&
    (ctx.callerScope?.kind === 'owner' || ctx.callerScope?.kind === 'runtime-paired')
  )
}

export function idleSwitchPersonalChat(
  runtime: RpcContext['runtime'],
  { sessionId, location }: { sessionId: string; location: AgentSessionExecutionLocation }
): boolean {
  if (
    location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    location.wslDistro !== null ||
    !isKnotportSessionId(sessionId) ||
    isBotGroupMemberSession(sessionId)
  ) {
    return false
  }
  // The owner's Home keeps its address, so its connector link and mail follow it to the new agent.
  const ownerHome = isOwnerBotHome(runtime, sessionId)
  if (
    (!ownerHome && findLinkForSession(runtime.requireStore(), sessionId)) ||
    runtime.chatTabPersonOf(sessionId) !== 'owner' ||
    runtime.chatTabPeople(sessionId).some((person) => person !== 'owner')
  ) {
    return false
  }
  try {
    return (
      resolveKnotportSessionParty(sessionId, runtime.getOrchestrationDb()).terminalHandle === null
    )
  } catch {
    return false
  }
}

type SwitchableConversation = {
  sessionId: string
  location: AgentSessionExecutionLocation
  committedProviderSwitches?: readonly unknown[]
}

/** A personal chat that switched agents names each turn's agent; its tail page says so, so the
 *  first frame does, rather than waiting for the options read. */
export function withSwitchedAgentPage<T extends { page: AgentSessionHistoryPage }>(
  ctx: RpcContext,
  { direction, sessionId }: { direction: string; sessionId: string },
  host: { deps: { store: { getConversation: (id: string) => SwitchableConversation | null } } },
  result: T
): Promise<T> {
  const record = direction === 'tail' ? host.deps.store.getConversation(sessionId) : null
  const history =
    record?.committedProviderSwitches?.length &&
    idleSwitchCallerAllowed(ctx) &&
    idleSwitchPersonalChat(ctx.runtime, record)
      ? { ...result, page: { ...result.page, switchedAgent: true as const } }
      : result
  return pairedAttachmentHistory(ctx, sessionId, history)
}

/** The owner's own Bot Home, which stages a switch behind its running turn instead of refusing. */
export function isOwnerBotHome(runtime: Pick<RpcContext['runtime'], 'bots'>, sessionId: string) {
  return runtime.bots.list().some((bot) => bot.chatSessionId === sessionId)
}
