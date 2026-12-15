import { isDeepStrictEqual } from 'node:util'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { agentSessionPinnedLaunchDirectory } from '../../../../agent-session/records/agent-session-record-launch-directory'
import {
  atRestCommandContextRevision,
  onAtRestCommandContextRetired
} from '../../../../../native-chat/agent-session-wire/options/at-rest-command-context'
import { structuredAgentSessionImmediatePermission } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { isConfinedTurnPolicy } from '../../../../../bots/shared-groups/non-owner-confinement-enforcement'
import {
  claimedOrdinaryOwnerChild,
  ordinaryOwnerInputCurrent,
  ordinaryOwnerToolMode
} from '../../../../../security/ordinary-owner-execution'
import { isSessionTainted } from '../../../../../security/taint-policy'
import {
  captureForegroundOwnerDiscovery,
  type ForegroundOwnerDiscoveryPurpose
} from '../../../../../security/foreground-owner-discovery'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { RpcContext } from '../../../core'
import { verifiedOwnerChatAuthority } from '../creation/structured-agent-session-gate'
import { idleSwitchPersonalChat } from '../conversation/structured-agent-session-idle-switch-admission'

/** Only the request handlers can capture this proof. Neither a renderer hint nor a cache can supply it. */
export async function foregroundOwnerDiscoveryFor(
  ctx: RpcContext,
  host: StructuredAgentSessionHost,
  sessionId: string,
  provider: string | undefined,
  purpose: ForegroundOwnerDiscoveryPurpose
) {
  const signal = ctx.signal
  const ownerAuthority = verifiedOwnerChatAuthority(ctx)
  const record = host.deps.store.getRecord(sessionId)
  if (
    !signal ||
    !ctx.connectionId ||
    ctx.plugin ||
    !record ||
    (provider !== undefined && provider !== record.provider) ||
    !ownerAuthority?.()
  ) {
    return undefined
  }
  const runtimeId = ctx.runtime.getRuntimeId()
  const providerAtAdmission = record.provider
  const workspaceId = record.location.workspaceId
  const launchDirectory = agentSessionPinnedLaunchDirectory(record)
  const fence = record.lease.runtimeFence
  const accountHome = structuredClone(record.accountHome)
  const worker = claimedOrdinaryOwnerChild(sessionId, fence)
  const workerMessage = worker?.messageId
  const settings = atRestCommandContextRevision()
  const initialBot = botOfSession(ctx.runtime.bots, sessionId, host)
  const current = () => {
    const active = host.deps.store.getRecord(sessionId)
    const bot = botOfSession(ctx.runtime.bots, sessionId, host)
    const policy = ctx.runtime.getSessionConfinementPolicy(sessionId)
    const asks = ctx.runtime.getOrchestrationDb().getBotConversationActsFor(sessionId)?.actsFor
    return Boolean(
      ownerAuthority() &&
      active &&
      ctx.runtime.getRuntimeId() === runtimeId &&
      atRestCommandContextRevision() === settings &&
      !host.deps.toolFreeSession?.(sessionId) &&
      active.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
      active.location.wslDistro === null &&
      active.location.workspaceId === workspaceId &&
      active.launchDirectory === launchDirectory &&
      active.provider === providerAtAdmission &&
      active.lease.runtimeFence === fence &&
      isDeepStrictEqual(active.accountHome, accountHome) &&
      ordinaryOwnerToolMode(
        active.provider,
        active.permissionMode,
        structuredAgentSessionImmediatePermission(host.deps, active)
      ) &&
      (idleSwitchPersonalChat(ctx.runtime, active) ||
        (worker?.workerDispatchId &&
          workerMessage !== undefined &&
          ordinaryOwnerInputCurrent(worker, workerMessage))) &&
      !isSessionTainted(sessionId) &&
      !isConfinedTurnPolicy(policy) &&
      (asks === undefined || (asks.length > 0 && asks.every((asker) => asker.kind === 'owner'))) &&
      bot?.id === initialBot?.id &&
      (!bot ||
        (bot.hostId === LOCAL_EXECUTION_HOST_ID &&
          !bot.remoteBot &&
          !bot.shareViewer &&
          !bot.paused &&
          bot.projectGitHubIssueRepo === undefined))
    )
  }
  const scope = await captureForegroundOwnerDiscovery({
    sessionId,
    provider: providerAtAdmission,
    purpose,
    accountHome,
    resolveWorkspace: async () =>
      launchDirectory ?? (await host.deps.resolveWorkspacePath?.(workspaceId)) ?? '',
    current,
    signal,
    budgetMs: purpose === 'models' ? 12_000 : 9_000
  })
  if (scope?.current()) {
    const unsubscribe = onAtRestCommandContextRetired(() => scope.close())
    scope.signal.addEventListener('abort', unsubscribe, { once: true })
    return scope
  }
  scope?.close()
  return undefined
}
