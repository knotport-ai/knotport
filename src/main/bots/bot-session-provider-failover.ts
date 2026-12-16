import { clearExplicitAgent, explicitSessionAgent } from './bot-explicit-agent'
import { botFailoverReservation } from '../providers/failover/bot-failover-reservation'
// Direct Bot chat pre-flight failover on send; a failed turn fails over through failOverBotRequest.
import type { Bot } from '../../shared/bot-types'
import { isBotAgent } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { TurnEndedVerdict } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { resolveAndApplyBotProviderFailover } from './bot-provider-failover'
import { noteSessionTurnSucceeded } from '../providers/failover/session-provider-failover'
import { requireStructuredHost } from './bot-structured-host'
import { reconcileResumedBotSessionPermissionMode } from './bot-session-permission-mode'

function botOwningWorkspace(runtime: KnotportRuntimeService, workspaceId: string): Bot | undefined {
  return runtime.bots
    .list()
    .find((candidate) => folderWorkspaceKey(candidate.folderWorkspaceId) === workspaceId)
}

/**
 * Pre-flight failover before sending a direct chat message to a Bot session.
 * Returns the updated `runtimeFence` if the session switched providers in place.
 */
export async function preflightBotSessionSend(
  runtime: KnotportRuntimeService,
  host: Pick<StructuredAgentSessionHost, 'deps' | 'mutations' | 'cancel' | 'conversation'>,
  sessionId: string,
  hasExplicitTargetSelection: boolean
): Promise<{ switched: boolean; runtimeFence?: number }> {
  const record = host.deps.store.getRecord(sessionId)
  if (!record || !isBotAgent(record.provider)) {
    return { switched: false }
  }
  const bot = botOwningWorkspace(runtime, record.location.workspaceId)
  if (!bot) {
    return { switched: false }
  }
  // Preserve the saved mode and recheck confinement before and after provider failover.
  await reconcileResumedBotSessionPermissionMode({
    runtime,
    host,
    sessionId
  }).catch(() => undefined)
  // Respect explicit agent choices, an already queued switch, or an in-flight failed-request move.
  if (
    hasExplicitTargetSelection ||
    record.pendingProviderSwitch ||
    explicitSessionAgent(runtime, sessionId) === record.provider ||
    botFailoverReservation(sessionId)
  ) {
    return { switched: false }
  }
  const applied = await resolveAndApplyBotProviderFailover(runtime, {
    bot,
    currentAgent: record.provider,
    sessionId,
    host,
    whenBusy: 'after-turn'
  })
  if (!applied) {
    return { switched: false }
  }
  await reconcileResumedBotSessionPermissionMode({
    runtime,
    host,
    sessionId
  }).catch(() => undefined)
  const nextRecord = host.deps.store.getRecord(sessionId)
  return { switched: true, runtimeFence: nextRecord?.lease.runtimeFence }
}

export function createRuntimeBotSessionPreflight(runtime: KnotportRuntimeService) {
  return async (sessionId: string): Promise<void> => {
    const host = await requireStructuredHost(runtime)
    await preflightBotSessionSend(runtime, host, sessionId, false)
  }
}

/** A direct Bot chat's turn ended. Failed requests fail over through the request-failure path
 *  (`failOverBotRequest`), which reads why the request failed; a turn that ran clears what failover
 *  remembered for the chat. */
export async function handleBotSessionUsageLimitTurnEnd(
  runtime: KnotportRuntimeService,
  sessionId: string,
  outcome: TurnEndedVerdict['outcome'] | undefined,
  endedTurn?: { provider?: string; hasPendingProviderSwitch?: boolean }
): Promise<boolean> {
  const host = await requireStructuredHost(runtime).catch(() => null)
  const record = host?.deps.store.getRecord(sessionId)
  const provider = endedTurn?.provider ?? record?.provider
  const hasPendingSwitch =
    endedTurn?.hasPendingProviderSwitch ?? Boolean(record?.pendingProviderSwitch)
  if (!hasPendingSwitch) {
    clearExplicitAgent(runtime, sessionId, provider)
  }
  if (outcome === 'success') {
    noteSessionTurnSucceeded(sessionId, provider)
  }
  return false
}
