import { randomUUID } from 'node:crypto'
import { getActiveApprovedWrite } from '../runtime/rpc/callers/active-call'
import type { ApprovedWriteCaller } from '../runtime/rpc/callers/rpc-caller-identity'
import {
  evaluateBotConnectorAccess,
  isGitHubPrApproveAction
} from '../../shared/context-adapters/permission-policy'
import { writeActionSummary } from '../../shared/context-adapters/write-action-summary'
import type {
  ContextAccessDecision,
  ContextAccessReason,
  ContextConnectorId,
  ContextWriteAction,
  WriteApprovalRequest
} from '../../shared/context-adapters/types'
import { GITHUB_BROKER_MERGE_ACTION } from '../../shared/security/github-broker-contract'
import type { GrantBot } from './connector-grants'
import {
  botName,
  grantsOfBot,
  resolvePolicyStore,
  type ConnectorPolicyStore
} from './connector-policy-store'
import type {
  LiveConnectorPolicyInput,
  LiveConnectorPolicyResult
} from './live-connector-policy-input'
import { formatLiveConnectorDenialMessage, parseGitHubTargetRepo } from './live-connector-denial'
import { approvalDigest, approvalReplay, enqueueWriteApproval } from './write-approval-enqueue'

export { parseGitHubTargetRepo }
export { externalClientPolicyInput } from './live-connector-policy-input'
export type {
  LiveConnectorPolicyInput,
  LiveConnectorPolicyResult
} from './live-connector-policy-input'
export { _resetLiveConnectorPolicyTestFallbackForTests } from './connector-policy-store'

export type LiveConnectorPolicyErrorCode =
  | 'connector_permission_denied'
  | 'connector_approval_required'

export class LiveConnectorPolicyError extends Error {
  constructor(
    readonly code: LiveConnectorPolicyErrorCode,
    readonly reason: ContextAccessReason,
    message: string,
    readonly approvalRequest?: WriteApprovalRequest
  ) {
    super(message)
    this.name = 'LiveConnectorPolicyError'
  }
}

const HIGH_IMPACT_GITHUB_WRITE_ACTIONS: ReadonlySet<string> = new Set([
  GITHUB_BROKER_MERGE_ACTION,
  'merge_pr',
  'github.mergePR',
  'github.setPRAutoMerge',
  'approve_pr'
])

function isHighImpactGitHubWrite(
  connector: ContextConnectorId,
  actionKind: string,
  writeAction: ContextWriteAction | undefined
): boolean {
  return (
    connector === 'github' &&
    (HIGH_IMPACT_GITHUB_WRITE_ACTIONS.has(actionKind) || isGitHubPrApproveAction(writeAction))
  )
}

function buildApprovalDecision(
  input: LiveConnectorPolicyInput,
  payload: Record<string, unknown>,
  summary: string
): Extract<ContextAccessDecision, { decision: 'requires_approval' }> {
  return {
    allowed: false,
    decision: 'requires_approval',
    reason: 'requires_write_approval',
    mode: 'ask_on_write',
    approvalRequest: {
      botId: input.botId,
      connectorId: input.connector,
      accountId: input.accountId,
      action: input.actionKind,
      payload,
      summary
    }
  }
}

type ApprovalAsk = Omit<WriteApprovalRequest, 'id' | 'status' | 'createdAt'>

const UNASKABLE_WRITE =
  'This action cannot be approved yet; set the connector to Auto write to allow it.'

/** The GitHub broker's merge has its own runner; every other approved write runs its replay. */
function canRunApproved(input: LiveConnectorPolicyInput): boolean {
  return input.replay !== undefined || input.actionKind === GITHUB_BROKER_MERGE_ACTION
}

/**
 * The gate a write was stopped at runs again when its approval does. It opens only for the call the
 * owner approved, while that request is being run; the executor has already checked the grant.
 */
function approvedDecision(
  approved: ApprovedWriteCaller,
  ask: ApprovalAsk,
  indexDb: ConnectorPolicyStore['indexDb'],
  judged: ContextAccessDecision
): ContextAccessDecision {
  const matches =
    approved.principalKey === ask.botId &&
    indexDb.getApprovalRequest(approved.requestId)?.status === 'approved' &&
    approvalDigest(ask) === approved.digest
  return matches
    ? { allowed: true, decision: 'allow', reason: 'allowed', mode: judged.mode }
    : { allowed: false, decision: 'deny', reason: 'approval_mismatch', mode: judged.mode }
}

/**
 * Evaluates the 4-pill connector policy (`off | read | ask_on_write | auto_write`), GitHub
 * `allowedRepos`, non-owner isolation, and taint downgrade, recording every decision in `context_audit_log`.
 */
export function evaluateLiveConnectorPermission(
  input: LiveConnectorPolicyInput
): LiveConnectorPolicyResult {
  const store = resolvePolicyStore(input.contextRuntime)
  const { indexDb } = store
  const principalType = input.principalType ?? 'bot'
  const principalKey = input.principalKey ?? input.botId
  // A bot's rows are made on first read; an external client has its own from the moment it attached.
  const grants =
    principalType === 'external_client'
      ? indexDb.grants
      : grantsOfBot(input.bot ?? input.botId, input.contextRuntime)
  const grant = grants.find(principalKey, input.connector)
  const tainted = input.tainted === true

  const payload: Record<string, unknown> = {
    ...input.payload,
    ...(input.targetRepo ? { repo: input.targetRepo } : {})
  }
  const summary =
    input.summary ??
    (input.replay ? writeActionSummary(input.replay.method, payload) : null) ??
    `${input.actionKind} on ${String(input.connector)}${input.targetRepo ? ` (${input.targetRepo})` : ''}`
  const writeAction: ContextWriteAction | undefined =
    input.operation === 'write'
      ? {
          connectorId: input.connector,
          accountId: input.accountId,
          action: input.actionKind,
          payload,
          summary
        }
      : undefined

  const isOwner = input.actsFor === 'owner'
  // No row is Off: every bot has its rows, and only a bot this host doesn't know lacks them.
  const mode = grant?.mode ?? 'off'
  let unaskable: true | undefined
  let decision: ContextAccessDecision = evaluateBotConnectorAccess({
    botId: principalKey,
    connectorId: input.connector,
    mode: isOwner && tainted && mode === 'auto_write' ? 'ask_on_write' : mode,
    allowedRepos: grant?.allowedRepos,
    allRepos: grant?.scope.allRepos,
    accounts: grant?.scope.accounts,
    accountId: input.accountId,
    operation: input.operation,
    caller: { isOwner, purpose: input.actionKind },
    writeAction
  })
  if (
    decision.decision === 'allow' &&
    input.operation === 'write' &&
    (input.alwaysAsk === true ||
      isHighImpactGitHubWrite(input.connector, input.actionKind, writeAction))
  ) {
    decision = buildApprovalDecision(input, payload, summary)
  }
  const ask: ApprovalAsk = {
    botId: principalKey,
    principalType,
    requesterLabel: input.requesterLabel ?? input.bot?.name ?? botName(input.botId),
    connectorId: input.connector,
    accountId: input.accountId,
    action: input.actionKind,
    payload,
    summary,
    ...(input.replay ? { replay: approvalReplay(input.replay.method, input.replay.params) } : {}),
    ...(input.originSessionId ? { originSessionId: input.originSessionId } : {})
  }
  const approved = input.operation === 'write' ? getActiveApprovedWrite() : undefined
  if (approved) {
    decision = approvedDecision(approved, ask, indexDb, decision)
  } else if (decision.decision === 'requires_approval' && !canRunApproved(input)) {
    decision = { allowed: false, decision: 'deny', reason: 'write_forbidden', mode }
    unaskable = true
  }

  const purposeParts = [input.actionKind]
  if (input.targetRepo) {
    purposeParts.push(`repo=${input.targetRepo}`)
  }
  if (tainted) {
    purposeParts.push('tainted')
  }
  indexDb.recordAudit({
    id: randomUUID(),
    timestamp: Date.now(),
    botId: principalKey,
    principalType,
    connectorId: input.connector,
    operation: input.operation,
    decision: decision.decision,
    reason: decision.reason,
    callerIsOwner: input.actsFor === 'owner',
    purpose: purposeParts.join(' | ')
  })

  if (decision.decision === 'allow') {
    return decision
  }
  if (decision.decision === 'requires_approval') {
    const approvalRequest = enqueueWriteApproval(store, ask)
    return {
      allowed: false,
      decision: 'requires_approval',
      reason: 'requires_write_approval',
      mode: 'ask_on_write',
      approvalRequest
    }
  }
  return {
    ...decision,
    ...(unaskable ? { unaskable } : {}),
    ...(decision.reason === 'repo_not_allowed' &&
    mode === 'auto_write' &&
    !grant?.allowedRepos?.length
      ? { needsRepoAllowlist: true }
      : {})
  }
}

/** Mandatory live connector enforcement gate: throws `LiveConnectorPolicyError` on deny or pending approval. */
export function enforceLiveConnectorPermission(
  input: LiveConnectorPolicyInput
): Extract<LiveConnectorPolicyResult, { allowed: true }> {
  const result = evaluateLiveConnectorPermission(input)
  if (result.allowed) {
    return result
  }
  if (result.decision === 'requires_approval') {
    throw new LiveConnectorPolicyError(
      'connector_approval_required',
      result.reason,
      formatLiveConnectorDenialMessage(input, result.reason, {
        approvalRequestId: result.approvalRequest.id
      }),
      result.approvalRequest
    )
  }
  throw new LiveConnectorPolicyError(
    'connector_permission_denied',
    result.reason,
    result.unaskable
      ? UNASKABLE_WRITE
      : formatLiveConnectorDenialMessage(input, result.reason, {
          needsRepoAllowlist: result.needsRepoAllowlist
        })
  )
}

/** Whether the owner (or a built-in bot's preset) set this connector, rather than the baseline. */
export function hasExplicitBotConnectorPermission(
  bot: GrantBot,
  connector: ContextConnectorId,
  contextRuntime?: ConnectorPolicyStore
): boolean {
  const grant = grantsOfBot(bot, contextRuntime).find(bot.id, connector)
  return grant !== null && grant.origin !== 'baseline'
}
