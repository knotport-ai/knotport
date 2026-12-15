import { turnActsForOwner } from '../../../../bots/bot-request-asker'
import {
  agentSessionLeaseAdmitsWriter,
  agentSessionLeaseIsReleased
} from '../../../../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type { AgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-record'
import { KNOTPORT_AGENT_SESSION_ID_ENV } from '../../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  isKnotportSessionId,
  type KnotportSessionId
} from '../../../../../shared/agent-session/identity/knotport-session-address'
import { KNOTPORT_SESSION_ADDRESS_PREFIX } from '../../../../../shared/agent-session/identity/knotport-session-address-prefix'
import { ORCHESTRATION_SESSION_CALLER_ERROR_CODES as CODES } from '../../../../../shared/orchestration/orchestration-session-caller-codes'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import { lookupKnotportAgentSession } from '../../../orchestration/mailbox/routing/structured-session-mail-address'
import { conversationRecordReader } from '../../../orchestration/addressing/session-lineage/structured-session-lineage'
import type { AgentSessionRecordStore } from '../../../agent-session/records/agent-session-record-store'
import { getStructuredAgentSessionHost } from '../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredWorkerHostScope } from '../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { RpcRequest } from '../../core'
import {
  verifySessionCapabilityToken,
  type SessionCapabilityTokenPayload
} from '../../../../security/session-capability-token'
import { isSessionTainted } from '../../../../security/taint-policy'
import { botGroupRoomOfSession, isPeopleBotSession } from '../../../../bots/bot-group-runtime'
import { isActivePeopleOwnerTurn } from '../../../../bots/shared-groups/people-owner-turn-context'
import { readBotTurn } from '../../methods/orchestration/messaging/bot-turn-read'

export const NO_EFFECTS = { effectsApplied: false } as const

/** A released (sleeping) session is still itself, so its background commands may act, except here. */
const NEEDS_RUNNING_AGENT: ReadonlySet<string> = new Set([
  // Each reads, or waits on and so holds back, the mail that wakes the session.
  'orchestration.check',
  'orchestration.ask',
  // Answers that the session is live.
  'orchestration.callerShow'
])

export function missingBotCaller(reason: string): OrchestrationError {
  return new OrchestrationError(
    'permission_denied',
    `${reason} Run the command from the bot's active owner chat with its own Knotport CLI. No effects were applied.`,
    NO_EFFECTS
  )
}

/** Recover missing shell identity for the same live owner turn. A token alone cannot
 * authenticate a delivery. Its host lease and owner turn context must still be active. */
export async function assertRecoverableOwnerBotCaller(
  runtime: KnotportRuntimeService,
  request: RpcRequest,
  record: AgentSessionRecord,
  principal: SessionCapabilityTokenPayload
): Promise<void> {
  const { sessionId } = record
  const params = request.params
  if (
    sessionId.includes('-confined-') ||
    botGroupRoomOfSession(runtime, sessionId) !== null ||
    runtime.getSessionConfinementPolicy(sessionId)?.confined ||
    isSessionTainted(sessionId) ||
    !agentSessionLeaseAdmitsWriter(record.lease) ||
    record.lastTurn?.state !== 'open' ||
    (params &&
      typeof params === 'object' &&
      (('on' in params && params.on !== undefined) ||
        ('onClient' in params && params.onClient !== undefined) ||
        ('senderPaneKey' in params && params.senderPaneKey !== undefined) ||
        (request.method === 'orchestration.send' &&
          'type' in params &&
          (params.type === 'worker_done' || params.type === 'heartbeat'))))
  ) {
    throw missingBotCaller('Knotport could not verify an active local owner turn for this bot.')
  }
  const verified = verifySessionCapabilityToken(request.agentCapabilityToken ?? request.authToken)
  if (!verified.ok || verified.payload.tokenId !== principal.tokenId) {
    throw missingBotCaller('The bot capability ended while Knotport was checking this turn.')
  }
  if (isPeopleBotSession(runtime, sessionId)) {
    if (!isActivePeopleOwnerTurn(sessionId, principal.botId)) {
      throw missingBotCaller(
        "Only the bot's verified owner can run this from a People chat or group via a direct @mention."
      )
    }
    const current = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
    if (
      !current ||
      !agentSessionLeaseAdmitsWriter(current.lease) ||
      current.lease.runtimeFence !== record.lease.runtimeFence ||
      current.lastTurn?.state !== 'open' ||
      current.lastTurn.at !== record.lastTurn.at ||
      isSessionTainted(sessionId) ||
      runtime.getSessionConfinementPolicy(sessionId)?.confined
    ) {
      throw missingBotCaller(
        'The verified owner turn ended while Knotport was checking this request.'
      )
    }
    return
  }
  const { turn, actsFor } = await readBotTurn(
    runtime,
    runtime.getOrchestrationDb(),
    sessionId
  ).catch(() => {
    throw missingBotCaller('Knotport could not read who opened this bot turn.')
  })
  const reVerified = verifySessionCapabilityToken(request.agentCapabilityToken ?? request.authToken)
  if (!reVerified.ok || reVerified.payload.tokenId !== principal.tokenId) {
    throw missingBotCaller('The bot capability ended while Knotport was checking this turn.')
  }
  const current = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
  if (
    turn.typedByAnother ||
    actsFor.length === 0 ||
    actsFor.some((asker) => asker.kind !== 'owner') ||
    !turnActsForOwner(turn) ||
    !current ||
    !agentSessionLeaseAdmitsWriter(current.lease) ||
    current.lease.runtimeFence !== record.lease.runtimeFence ||
    current.lastTurn?.state !== 'open' ||
    current.lastTurn.at !== record.lastTurn.at ||
    isSessionTainted(sessionId) ||
    runtime.getSessionConfinementPolicy(sessionId)?.confined
  ) {
    throw missingBotCaller('The current turn is not a verified local owner request for this bot.')
  }
}

/** The record of the session an id names, refused unless that session runs on this host and may act now. */
export async function readActingSessionRecord(
  runtime: Pick<KnotportRuntimeService, 'ensureStructuredAgentSessionHost'>,
  claimed: unknown,
  method: string
): Promise<{ sessionId: KnotportSessionId; record: AgentSessionRecord }> {
  if (typeof claimed !== 'string' || !isKnotportSessionId(claimed)) {
    throw new OrchestrationError(
      CODES.unknown,
      'The caller named an ID that is not a Knotport session ID. No effects were applied.',
      NO_EFFECTS
    )
  }
  const record = await readSessionRecord(runtime, claimed)
  assertSessionCanAct(claimed, record, method)
  return { sessionId: claimed, record }
}

/** The workspace an acting session runs in, refused like readActingSessionRecord. */
export async function readActingSessionWorkspaceKey(
  runtime: Pick<KnotportRuntimeService, 'ensureStructuredAgentSessionHost'>,
  sessionId: string,
  method: string
): Promise<string> {
  return (await readActingSessionRecord(runtime, sessionId, method)).record.location.workspaceId
}

async function readSessionRecord(
  runtime: Pick<KnotportRuntimeService, 'ensureStructuredAgentSessionHost'>,
  sessionId: string
): Promise<AgentSessionRecord> {
  let store: AgentSessionRecordStore | null
  try {
    await runtime.ensureStructuredAgentSessionHost()
    store = getStructuredAgentSessionHost()?.deps.store ?? null
  } catch {
    store = null
  }
  if (!store) {
    throw new OrchestrationError(
      CODES.notLive,
      `Agent session ${sessionId} cannot be verified: this Knotport is not running its agent-session host. No effects were applied.`,
      NO_EFFECTS
    )
  }
  const found = lookupKnotportAgentSession(conversationRecordReader(store), sessionId)
  if (found.kind === 'found') {
    return store.requireWritableRecord(found.record.sessionId)
  }
  if (found.kind === 'provider-id') {
    throw new OrchestrationError(
      CODES.providerId,
      `${sessionId} is the provider's own session id, which changes on /clear. This session's Knotport session ID is ${KNOTPORT_SESSION_ADDRESS_PREFIX}${found.knotportSessionId}; set ${KNOTPORT_AGENT_SESSION_ID_ENV}=${found.knotportSessionId} instead. No effects were applied.`,
      { ...NO_EFFECTS, knotportSessionId: found.knotportSessionId }
    )
  }
  throw new OrchestrationError(
    CODES.unknown,
    `No Knotport agent session ${sessionId} exists on this host. No effects were applied.`,
    NO_EFFECTS
  )
}

function assertSessionCanAct(sessionId: string, record: AgentSessionRecord, method: string): void {
  if (!structuredWorkerHostScope(record.location)) {
    throw hostBoundary(
      `Agent session ${sessionId} runs on another host, and a Knotport session ID identifies a caller only on the host that runs that session.`
    )
  }
  const { lease } = record
  if (
    agentSessionLeaseAdmitsWriter(lease) ||
    (agentSessionLeaseIsReleased(lease) && !NEEDS_RUNNING_AGENT.has(method))
  ) {
    return
  }
  const reason = agentSessionLeaseIsReleased(lease)
    ? 'is not running right now. Its commands can still send; it reads its mail once new mail or a user turn wakes it.'
    : lease.handoffStage !== null
      ? 'is changing owners on this host. Retry when that finishes.'
      : 'has no live owner on this host right now. Retry once it is running.'
  throw new OrchestrationError(
    CODES.notLive,
    `Agent session ${sessionId} ${reason} No effects were applied.`,
    NO_EFFECTS
  )
}

export function hostBoundary(reason: string): OrchestrationError {
  return new OrchestrationError(
    CODES.hostBoundary,
    `${reason} Run the command on that host. No effects were applied.`,
    NO_EFFECTS
  )
}
