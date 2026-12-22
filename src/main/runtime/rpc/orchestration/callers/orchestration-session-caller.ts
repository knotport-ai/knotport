import { OWNER_RECOVERY_METHODS } from '../../../../../shared/orchestration/orchestration-owner-recovery'
import {
  isKnotportSessionId,
  parseKnotportSessionAddress
} from '../../../../../shared/agent-session/identity/knotport-session-address'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type {
  OrchestrationEntryCaller,
  OrchestrationSessionCaller
} from '../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import { canonicalKnotportSessionId } from '../../../orchestration/addressing/session-lineage/canonical-knotport-session-id'
import type { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import {
  resolveDeclaredCallerParty,
  resolveKnotportSessionParty,
  resolveOrchestrationParty
} from '../../../orchestration/addressing/orchestration-party'
import {
  BOT_ITEM_READ_METHOD_NAMES,
  BOT_ITEM_WRITE_METHOD_NAMES
} from '../../../../../shared/bots/bot-items'
import {
  COLLAB_READ_METHOD_NAMES,
  COLLAB_WRITE_METHOD_NAMES
} from '../../../../../shared/collab/collab-methods'
import { CONNECTOR_POST_METHOD_NAMES } from '../../../../../shared/connector-action-contract'
import type { RpcRequest } from '../../core'
import { BACKGROUND_WAKE_SENDER } from '../../../../../shared/orchestration/mailbox/background-wake-sender'
import { isOwnBackgroundWakeSend } from '../../../orchestration/mailbox/senders/own-background-wake'
import type { OrchestrationCallerField } from '../../methods/orchestration/access/orchestration-method-access'
import type { SessionCapabilityTokenPayload } from '../../../../security/session-capability-token'
import { isSessionTainted } from '../../../../security/taint-policy'
import { botOfSession } from '../../../../bots/bot-session-tabs'
import {
  NO_EFFECTS,
  missingBotCaller,
  assertRecoverableOwnerBotCaller,
  readActingSessionRecord,
  hostBoundary
} from './acting-session-record'
export { readActingSessionRecord, readActingSessionWorkspaceKey } from './acting-session-record'

export type OrchestrationRequestRoute = {
  /** Set only by the paired WebSocket route: the request came from another host's client. */
  pairedDeviceId?: string
  /** Set after the broker verified the signature, expiry and revocation state. */
  agentPrincipal?: SessionCapabilityTokenPayload
  agentBrokerChannel?: boolean
}

export type ResolvedOrchestrationRequest = {
  /** The request with its declared caller bound to the session and its evidence reduced to it. */
  request: RpcRequest
  caller?: OrchestrationEntryCaller
}

/** Non-orchestration methods whose authority depends on the calling session, so it is verified for them too. */
const SESSION_CALLER_METHODS: ReadonlySet<string> = new Set([
  'automation.create',
  'automation.update',
  ...BOT_ITEM_WRITE_METHOD_NAMES,
  ...BOT_ITEM_READ_METHOD_NAMES,
  ...COLLAB_WRITE_METHOD_NAMES,
  ...COLLAB_READ_METHOD_NAMES,
  ...CONNECTOR_POST_METHOD_NAMES
])

const ownerRecoveryMethods: ReadonlySet<string> = new Set(OWNER_RECOVERY_METHODS)

function authenticatedBotTool(
  { method, orchestrationCompatibilityEvidence }: RpcRequest,
  route: OrchestrationRequestRoute | undefined
): SessionCapabilityTokenPayload | undefined {
  const principal = route?.agentPrincipal
  if (
    route?.agentBrokerChannel &&
    principal?.principalKind === 'bot' &&
    !principal.sessionToolsOnly &&
    !principal.github &&
    (method === 'orchestration.callerShow' ||
      method === 'orchestration.workerStart' ||
      method === 'cos.delegate' ||
      (orchestrationCompatibilityEvidence?.agentSessionId === undefined &&
        ownerRecoveryMethods.has(method)))
  ) {
    return principal
  }
  return undefined
}

/** Detect session evidence or a declared session caller synchronously so terminal calls avoid another async hop. */
export function needsOrchestrationCallerResolution(
  request: RpcRequest,
  callerField: OrchestrationCallerField | undefined,
  route?: OrchestrationRequestRoute
): boolean {
  if (authenticatedBotTool(request, route)) {
    return true
  }
  if (SESSION_CALLER_METHODS.has(request.method)) {
    return request.orchestrationCompatibilityEvidence?.agentSessionId !== undefined
  }
  if (!request.method.startsWith('orchestration.')) {
    return false
  }
  return (
    request.orchestrationCompatibilityEvidence?.agentSessionId !== undefined ||
    declaredSessionAddress(request, callerField) !== undefined
  )
}

function declaredSessionAddress(
  request: RpcRequest,
  name: OrchestrationCallerField | undefined
): string | undefined {
  const params: unknown = request.params
  if (!name || !params || typeof params !== 'object' || Array.isArray(params)) {
    return undefined
  }
  const values: Record<string, unknown> = { ...params }
  const declared = values[name]
  return typeof declared === 'string' && parseKnotportSessionAddress(declared)
    ? declared
    : undefined
}

/** Only for a request `needsOrchestrationCallerResolution` accepts. Throws the refusal, if any. */
export async function resolveOrchestrationSessionCaller(
  runtime: KnotportRuntimeService,
  request: RpcRequest,
  route: OrchestrationRequestRoute | undefined,
  /** The method's declared caller field (its access declaration), if it reads one. */
  callerField: OrchestrationCallerField | undefined
): Promise<ResolvedOrchestrationRequest> {
  const evidence = request.orchestrationCompatibilityEvidence
  const principal = authenticatedBotTool(request, route)
  const claimed = evidence?.agentSessionId ?? principal?.sessionId
  if (claimed === undefined) {
    return {
      request: bindDeclaredSessionAddress(runtime.getOrchestrationDb(), request, callerField)
    }
  }
  if (route?.pairedDeviceId !== undefined) {
    throw hostBoundary(
      'This request reached Knotport from a paired client, and a Knotport session ID identifies a caller only on the host that runs that session.'
    )
  }
  if (evidence?.host) {
    throw hostBoundary(
      `This command ran in ${evidence.host.kind === 'ssh' ? 'an SSH' : 'a WSL'} environment, and a Knotport session ID identifies a caller only on the host that runs that session.`
    )
  }
  if (principal && claimed !== principal.sessionId) {
    throw missingBotCaller('The signed bot identity does not match the named session.')
  }
  const { sessionId, record } = await readActingSessionRecord(runtime, claimed, request.method)
  const db = runtime.getOrchestrationDb()
  if (principal) {
    if (principal.actsFor !== 'owner' || principal.tainted || isSessionTainted(sessionId)) {
      throw missingBotCaller('This bot capability does not represent an untainted owner session.')
    }
    if (
      principal.sessionId !== sessionId ||
      botOfSession(runtime.bots, sessionId)?.id !== principal.botId
    ) {
      throw missingBotCaller('The signed bot identity does not match this session.')
    }
    if (evidence?.agentSessionId === undefined) {
      await assertRecoverableOwnerBotCaller(runtime, request, record, principal)
    }
  }
  const caller: OrchestrationSessionCaller = Object.freeze({
    ...resolveKnotportSessionParty(sessionId, db),
    sessionId,
    workspaceId: record.location.workspaceId
  })
  return {
    request: {
      ...request,
      params: bindDeclaredCaller(callerField, request, caller, db),
      // Session identity wins; discard terminal attestation on the same request.
      orchestrationCompatibilityEvidence: { agentSessionId: sessionId }
    },
    caller
  }
}

/** A request with no session id that declares an `knotport_session_id:` caller: a worker's is its handle. */
function bindDeclaredSessionAddress(
  db: OrchestrationDb,
  request: RpcRequest,
  name: OrchestrationCallerField | undefined
): RpcRequest {
  const declared = declaredSessionAddress(request, name)
  const params: unknown = request.params
  if (!name || declared === undefined || !params || typeof params !== 'object') {
    return request
  }
  const party = resolveDeclaredCallerParty(declared, db)
  return { ...request, params: { ...params, [name]: party.address } }
}

/** Whether a declared caller names this session: any spelling that resolves to its party. */
function declaredNamesCaller(
  declared: unknown,
  caller: OrchestrationSessionCaller,
  db: OrchestrationDb
): boolean {
  if (typeof declared !== 'string') {
    return false
  }
  if (isKnotportSessionId(declared)) {
    return canonicalKnotportSessionId(declared) === caller.knotportSessionId
  }
  try {
    return resolveOrchestrationParty(declared, db).address === caller.address
  } catch {
    return false
  }
}

/** The declared caller, if any, must name this session; it is then replaced by its address. */
function bindDeclaredCaller(
  name: OrchestrationCallerField | undefined,
  { method, params }: Pick<RpcRequest, 'method' | 'params'>,
  caller: OrchestrationSessionCaller,
  db: OrchestrationDb
): unknown {
  if (!name || !params || typeof params !== 'object' || Array.isArray(params)) {
    return params
  }
  const values: Record<string, unknown> = { ...params }
  const declared = values[name]
  // The session's own background job waking it: still this caller, but sent as Knotport's wake.
  if (method === 'orchestration.send' && isOwnBackgroundWakeSend(values, caller, db)) {
    values[name] = BACKGROUND_WAKE_SENDER
    return values
  }
  if (declared !== undefined && !declaredNamesCaller(declared, caller, db)) {
    throw consumerFenced(caller, String(declared))
  }
  // Check restart fallback may use only the session's own pane key.
  if (values.terminalPaneKey !== undefined && values.terminalPaneKey !== caller.paneKey) {
    throw consumerFenced(caller, `pane ${String(values.terminalPaneKey)}`)
  }
  values[name] = caller.address
  return values
}

function consumerFenced(caller: OrchestrationSessionCaller, declared: string): OrchestrationError {
  return new OrchestrationError(
    'consumer_fenced',
    `This caller is agent session ${caller.sessionId} and cannot act as ${declared}. No effects were applied.`,
    NO_EFFECTS
  )
}
