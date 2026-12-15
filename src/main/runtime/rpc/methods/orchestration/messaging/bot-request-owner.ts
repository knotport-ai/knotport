import { agentSessionLeaseAdmitsWriter } from '../../../../../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { sessionCapabilityTokens } from '../../../../../security/session-capability-token'
import { readBotTurn } from './bot-turn-read'
import type { BotRequestRecord } from '../../../../../bots/bot-request-view'
import type { MessageRow } from '../../../../orchestration/db/orchestration-records'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { ActingSender, ReceivingBot, ActingMail } from './bot-recipient'
import { parseKnotportSessionAddress } from '../../../../../../shared/agent-session/identity/knotport-session-address'
import { agentSessionAccountHomesEqual } from '../../../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { getStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredAgentSessionImmediatePermission } from '../../../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import {
  captureOwnerMailSource,
  rememberOwnerMail
} from '../../../../../security/ordinary-owner-mail'
import {
  ordinaryOwnerBuild,
  currentOrdinaryOwnerAuthority,
  ordinaryOwnerToolMode,
  isOrdinaryOwnerHome
} from '../../../../../security/ordinary-owner-authority'
import type { RpcContext } from '../../../core'
import type { KnotportRuntimeService } from '../../../../knotport-runtime'
import { resolveBotPrivilegeLevel } from './bot-request-ceiling'

export async function ownerRequestSource(context: RpcContext, sessionId: string | undefined) {
  const principal = context.agentPrincipal
  if (
    !principal ||
    principal.sessionId !== sessionId ||
    context.caller?.kind !== 'agent-session' ||
    context.caller.sessionId !== sessionId ||
    context.caller.botId !== principal.botId ||
    context.caller.principalKind !== principal.principalKind ||
    context.caller.tainted ||
    context.caller.actsFor !== 'owner' ||
    !context.agentBrokerChannel ||
    (context.callerScope && context.callerScope.kind !== 'owner')
  ) {
    return undefined
  }
  const pinned = captureOwnerMailSource(principal)
  if (pinned) {
    return pinned
  }
  // A client steer can outlive the provider's input marker. Authenticate the current
  // turn from the host journal, never from a bot name or the child's token alone.
  const runtime = context.runtime
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(principal.sessionId)
  if (
    !host ||
    !record ||
    !sessionId ||
    principal.principalKind !== 'bot' ||
    principal.actsFor !== 'owner' ||
    principal.github ||
    principal.sessionToolsOnly ||
    principal.tainted ||
    !ordinaryOwnerBuild() ||
    !agentSessionLeaseAdmitsWriter(record.lease) ||
    record.lastTurn?.state !== 'open' ||
    sessionId.includes('-confined-')
  ) {
    return undefined
  }
  const mode = structuredAgentSessionImmediatePermission(host.deps, record)
  if (mode !== 'ask' && mode !== 'full-access') {
    return undefined
  }
  const current = () =>
    currentOrdinaryOwnerAuthority(
      sessionId,
      () =>
        !sessionCapabilityTokens.expiredOrRevoked(principal) &&
        !runtime.getSessionConfinementPolicy?.(sessionId)?.confined
    )
  const admitting = () => {
    const live = host.deps.store.getRecord(sessionId)
    return (
      current() &&
      host === getStructuredAgentSessionHost() &&
      !!live &&
      agentSessionLeaseAdmitsWriter(live.lease) &&
      live.lease.runtimeFence === record.lease.runtimeFence &&
      live.lastTurn?.state === 'open' &&
      live.lastTurn.at === record.lastTurn?.at &&
      structuredAgentSessionImmediatePermission(host.deps, live) === mode
    )
  }
  const input = await readBotTurn(
    runtime,
    runtime.getOrchestrationDb(),
    sessionId,
    undefined,
    record.lease.runtimeFence
  ).catch(() => undefined)
  if (!input || !admitting()) {
    return undefined
  }
  const { turn, conversation, actsFor, triggeredBy } = input
  if (
    !turn.rootItemId ||
    !turn.typedByOwner ||
    turn.typedByAnother ||
    turn.readBack ||
    turn.automationRun ||
    turn.requestIds.length ||
    conversation ||
    triggeredBy ||
    !actsFor.length ||
    actsFor.some((a) => a.kind !== 'owner')
  ) {
    return undefined
  }
  return { sessionId, mode, current, admitting } as const
}

function ownerRequestEndpoints(
  runtime: KnotportRuntimeService,
  source: NonNullable<Awaited<ReturnType<typeof ownerRequestSource>>>,
  receiver: string,
  record: BotRequestRecord
) {
  const from = pinOwnerEndpoint(
    runtime,
    source.sessionId,
    record.fromBotId,
    (mode) => mode === source.mode
  )
  const to = pinOwnerEndpoint(
    runtime,
    receiver,
    record.toBotId,
    (mode) =>
      mode === 'ask' ||
      (source.mode === 'full-access' &&
        (!record.callerCeiling || record.callerCeiling.level === 'full-access'))
  )
  return () => runtime.bots.enabled() && from() && to()
}

export function bindOwnerRequest(
  args: Pick<ActingMail, 'teammate'> & {
    runtime: KnotportRuntimeService
    db: OrchestrationDb
    receiving: ReceivingBot
    acting: ActingSender
    pairedSender?: unknown
    ownerSource?: Awaited<ReturnType<typeof ownerRequestSource>>
  },
  address: string,
  record: BotRequestRecord,
  message: MessageRow
) {
  const destination = parseKnotportSessionAddress(address) ?? args.receiving.chat
  const source = args.ownerSource
  if (
    source &&
    source.sessionId === args.acting.sessionId &&
    destination &&
    !args.pairedSender &&
    !args.teammate
  ) {
    rememberOwnerMail(
      args.db,
      message,
      destination,
      record,
      source,
      ownerRequestEndpoints(args.runtime, source, destination, record)
    )
  }
}

export function pinOwnerEndpoint(
  runtime: KnotportRuntimeService,
  sessionId: string,
  botId: string | null,
  allows: (mode: 'ask' | 'full-access') => boolean
) {
  const host = getStructuredAgentSessionHost()

  // An unavailable session store must not strand mail already admitted to the database.
  const snapshot = () => host?.deps.store.getRecord(sessionId)
  let start: ReturnType<typeof snapshot>
  let mode
  try {
    start = snapshot()
    mode = host && start && structuredAgentSessionImmediatePermission(host.deps, start)
  } catch {
    return () => false
  }
  // Pin both ends. A manual choice made after sending invalidates this exact handoff.
  if (
    !start ||
    !host ||
    (mode !== 'ask' && mode !== 'full-access') ||
    !ordinaryOwnerToolMode(start.provider, start.permissionMode, mode) ||
    !allows(mode)
  ) {
    return () => false
  }
  const pinnedMode = mode
  return () =>
    currentOrdinaryOwnerAuthority(sessionId, () => {
      const live = host?.deps.store.getRecord(sessionId)
      const bot = botOfSession(runtime.bots, sessionId, host)
      return (
        host === getStructuredAgentSessionHost() &&
        !!live &&
        start.location.workspaceId === live.location.workspaceId &&
        live.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
        live.location.wslDistro === null &&
        live.provider === start.provider &&
        live.providerSwitchedAtFence === start.providerSwitchedAtFence &&
        agentSessionAccountHomesEqual(live.accountHome, start.accountHome) &&
        structuredAgentSessionImmediatePermission(host.deps, live) === pinnedMode &&
        (bot?.id ?? null) === botId &&
        (!bot ||
          (isOrdinaryOwnerHome(bot) &&
            !bot.paused &&
            (pinnedMode === 'ask' || resolveBotPrivilegeLevel(runtime, bot) === 'full-access')))
      )
    })
}
