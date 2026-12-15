import {
  AGENT_SESSION_ACCEPTED_SEND_RUNTIME_CAPABILITY,
  AGENT_SESSION_PENDING_SEND_RESULT_RUNTIME_CAPABILITY
} from '../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY } from '../../../../../../shared/agent-session/requests/agent-session-current-requests-capability'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { agentSessionAccountHomesEqual } from '../../../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { agentSessionSendSubmission } from '../../../../../../shared/agent-session/agent-session-wire'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { STRUCTURED_AGENT_SESSION_START_WAIT_MS } from '../../../../../native-chat/agent-session-wire/delivery/structured-agent-session-send-settlement'
import type { RpcContext } from '../../../core'
import {
  requireStructuredAgentAudience,
  requireStructuredSessionHost,
  structuredCallerFor,
  verifiedOwnerChatAuthority
} from '../creation/structured-agent-session-gate'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import { readsQueuedImageCards } from '../attachments/structured-agent-session-queued-image-capability'
import { recordMobileChatSend } from '../../../../../telemetry/mobile-client-telemetry'
import { typedByOf } from '../../../callers/rpc-caller-typed-by'
import { structuredAgentSessionImmediatePermission } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { githubBrokerScopeForBotHome } from '../../../../../security/github-broker-scope'
import {
  ordinaryOwnerBuild,
  ordinaryOwnerToolMode
} from '../../../../../security/ordinary-owner-execution'
import { preflightBotSessionSend } from '../../../../../bots/bot-session-provider-failover'

/** Older clients wait past acceptance until handoff/rejection because they cannot show later failure.
 * Command-queued replies avoid request timeout; clients predating pending replies still wait for provider response. */
export async function sendStructuredAgentSessionForClient(
  params: Parameters<StructuredAgentSessionHost['send']>[1] & {
    targetSelection?: { agent: string }
  },
  context: RpcContext
) {
  if (params.envelope.sessionId.startsWith('bot-group-')) {
    throw new Error('Send through the group conversation to preserve its audience and provenance.')
  }
  const host = requireStructuredSessionHost(context, params.envelope.sessionId)
  // A pick names the agent the chat will run next, so this client must be able to use it.
  if (params.targetSelection && isAgentSessionProviderSwitchReleased()) {
    requireStructuredAgentAudience(context, params.targetSelection.agent)
  }
  // Pre-flight provider failover for Bot sessions whose current provider hit its usage limit.
  const preflight = await preflightBotSessionSend(
    context.runtime,
    host,
    params.envelope.sessionId,
    Boolean(params.targetSelection)
  ).catch(() => ({ switched: false as const, runtimeFence: undefined }))
  const envelope =
    preflight.switched && preflight.runtimeFence !== undefined
      ? { ...params.envelope, expectedRuntimeFence: preflight.runtimeFence }
      : params.envelope
  // Person provenance lets undelivered text recover as an ordinary queued card.
  const currentOwner = verifiedOwnerChatAuthority(context)
  const typedBy =
    currentOwner && context.pairedOwnerExecution
      ? { by: 'device' as const, deviceId: context.pairedOwnerExecution.deviceId, own: true }
      : typedByOf(context)
  const record = host.deps.store.getRecord(params.envelope.sessionId)
  const expectedProvider = params.targetSelection?.agent ?? record?.provider
  const directLocalOwner =
    record &&
    currentOwner &&
    currentOwner() &&
    !params.body.command &&
    !params.body.sentAs &&
    !params.body.itemOwner &&
    !params.body.from &&
    params.body.origin !== 'automation-run' &&
    !params.usageLimitContinuationOfTurnItemId &&
    !params.failedTurnContinuationOfTurnItemId &&
    (!params.targetSelection ||
      expectedProvider === record.provider ||
      (host.deps.isProviderSwitchReleased?.() ?? isAgentSessionProviderSwitchReleased())) &&
    record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    record.location.wslDistro === null &&
    ordinaryOwnerToolMode(
      record.provider,
      record.permissionMode,
      structuredAgentSessionImmediatePermission(host.deps, record)
    )
  const bot =
    record &&
    process.platform === 'darwin' &&
    context.caller?.kind === 'desktop' &&
    (context.callerScope === undefined || context.callerScope.kind === 'owner') &&
    !params.usageLimitContinuationOfTurnItemId &&
    !params.failedTurnContinuationOfTurnItemId &&
    !params.targetSelection &&
    record.provider === 'codex' &&
    record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    record.location.wslDistro === null &&
    structuredAgentSessionImmediatePermission(host.deps, record) === 'full-access'
      ? botOfSession(context.runtime.bots, params.envelope.sessionId, host)
      : null
  const scope =
    bot?.hostId === LOCAL_EXECUTION_HOST_ID
      ? githubBrokerScopeForBotHome(bot, context.runtime.requireStore())
      : undefined
  const result = await host.send(structuredCallerFor(context), {
    ...params,
    envelope,
    body: { ...params.body, ...(typedBy ? { typedBy } : {}) },
    userSend: true,
    ordinaryOwnerCurrent:
      directLocalOwner && ordinaryOwnerBuild()
        ? (phase) => {
            const active = host.deps.store.getRecord(envelope.sessionId)
            return Boolean(
              currentOwner() &&
              active &&
              active.provider === (phase === 'queue' ? record.provider : expectedProvider) &&
              (phase !== 'queue' ||
                (active.providerSwitchedAtFence === record.providerSwitchedAtFence &&
                  agentSessionAccountHomesEqual(active.accountHome, record.accountHome))) &&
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
        : undefined,
    ordinaryPairedOwner: directLocalOwner ? context.pairedOwnerExecution : undefined,
    botOwnerGithub:
      scope &&
      bot &&
      !(directLocalOwner && ordinaryOwnerBuild() && bot.projectGitHubIssueRepo === undefined)
        ? {
            botId: bot.id,
            scope,
            currentScope: () => {
              const current = botOfSession(context.runtime.bots, envelope.sessionId, host)
              const active = host.deps.store.getRecord(envelope.sessionId)
              return current?.id === bot.id &&
                current.hostId === LOCAL_EXECUTION_HOST_ID &&
                active &&
                structuredAgentSessionImmediatePermission(host.deps, active) === 'full-access'
                ? githubBrokerScopeForBotHome(current, context.runtime.requireStore())
                : undefined
            }
          }
        : undefined,
    queuedImageCards: readsQueuedImageCards(context)
  })
  recordMobileChatSend(context.clientKind, host.sessionAgent(params.envelope.sessionId), result)
  const capabilities = context.clientCapabilities ?? []
  if (
    !result.ok ||
    // Queue receipts replay unchanged, including to older clients.
    agentSessionSendSubmission(result.value)?.dispatchState !== 'pending' ||
    context.clientKind === undefined ||
    capabilities.includes(AGENT_SESSION_ACCEPTED_SEND_RUNTIME_CAPABILITY) ||
    // Phones advertising current requests (0.0.57+) draw a later rejection in place.
    (context.clientKind === 'mobile' &&
      capabilities.includes(AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY))
  ) {
    return result
  }
  // The start that used to run before the reply now runs after acceptance, so both waits cover it.
  const settled = await host.waitForSendSettlement(
    params.envelope.sessionId,
    result.value.clientMessageId,
    {
      until: capabilities.includes(AGENT_SESSION_PENDING_SEND_RESULT_RUNTIME_CAPABILITY)
        ? 'handed-over-or-behind-command'
        : 'answered',
      budgetMs: STRUCTURED_AGENT_SESSION_START_WAIT_MS,
      ...(context.signal ? { signal: context.signal } : {})
    }
  )
  return settled ? { ...result, ...settled } : result
}
