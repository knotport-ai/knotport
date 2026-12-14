import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { agentSessionAccountHomesEqual } from '../../../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { structuredAgentSessionImmediatePermission } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { QueuedOwnerIntent } from '../../../../../native-chat/agent-session-wire/delivery/structured-agent-session-owner-queue'
import { githubBrokerScopeForBotHome } from '../../../../../security/github-broker-scope'
import {
  ordinaryOwnerBuild,
  ordinaryOwnerToolMode,
  supportsOrdinaryOwnerPermission
} from '../../../../../security/ordinary-owner-execution'
import type { RpcContext } from '../../../core'
import { verifiedOwnerChatAuthority } from '../creation/structured-agent-session-gate'

export function currentQueuedOwnerIntent(
  ctx: RpcContext,
  host: StructuredAgentSessionHost,
  sessionId: string
): QueuedOwnerIntent | undefined {
  const currentOwner = verifiedOwnerChatAuthority(ctx)
  if (!currentOwner || !ordinaryOwnerBuild()) {
    return undefined
  }
  const initial = host.deps.store.getRecord(sessionId)
  if (!initial || !supportsOrdinaryOwnerPermission(initial.provider)) {
    return undefined
  }
  const current = () => {
    const record = host.deps.store.getRecord(sessionId)
    return (
      currentOwner() &&
      !!record &&
      record.provider === initial.provider &&
      record.providerSwitchedAtFence === initial.providerSwitchedAtFence &&
      agentSessionAccountHomesEqual(record.accountHome, initial.accountHome) &&
      record.location.workspaceId === initial.location.workspaceId &&
      record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      record.location.wslDistro === null &&
      ordinaryOwnerToolMode(
        record.provider,
        record.permissionMode,
        structuredAgentSessionImmediatePermission(host.deps, record)
      )
    )
  }
  if (!current()) {
    return undefined
  }
  const bot = initial.provider === 'codex' ? botOfSession(ctx.runtime.bots, sessionId, host) : null
  const currentScope = () => {
    if (!bot || !current()) {
      return undefined
    }
    const liveBot = botOfSession(ctx.runtime.bots, sessionId, host)
    return liveBot?.id === bot.id && liveBot.hostId === LOCAL_EXECUTION_HOST_ID
      ? githubBrokerScopeForBotHome(liveBot, ctx.runtime.requireStore())
      : undefined
  }
  const scope = currentScope()
  return {
    current,
    pairedOwner: ctx.pairedOwnerExecution,
    github: scope && bot ? { botId: bot.id, scope, currentScope } : undefined
  }
}
