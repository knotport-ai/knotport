import { randomUUID } from 'node:crypto'
import {
  evaluateBotConnectorAccess,
  isGitHubPrApproveAction
} from '../../shared/context-adapters/permission-policy'
import type {
  BotConnectorPermissionMode,
  ContextAccessDecision,
  ContextAccessReason,
  ContextConnectorId,
  ContextOperation,
  ContextWriteAction,
  WriteApprovalRequest
} from '../../shared/context-adapters/types'
import { GITHUB_BROKER_MERGE_ACTION } from '../../shared/security/github-broker-contract'
import type { GrantBot } from './connector-grants'
import {
  grantsOfBot,
  resolvePolicyStore,
  type ConnectorPolicyStore
} from './connector-policy-store'
import { formatLiveConnectorDenialMessage, parseGitHubTargetRepo } from './live-connector-denial'

export { parseGitHubTargetRepo }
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

export type LiveConnectorPolicyInput = {
  botId: string
  connector: ContextConnectorId
  operation: ContextOperation
  actionKind: string
  targetRepo?: string | null
  actsFor: 'owner' | 'non_owner'
  tainted?: boolean
  accountId?: string
  payload?: Record<string, unknown>
  summary?: string
  /** The bot's record when the caller holds it; otherwise the host's bots are asked. */
  bot?: GrantBot
  contextRuntime?: ConnectorPolicyStore
}

export type LiveConnectorPolicyResult =
  | {
      allowed: true
      decision: 'allow'
      reason: 'allowed'
      mode: BotConnectorPermissionMode
    }
  | {
      allowed: false
      decision: 'requires_approval'
      reason: 'requires_write_approval'
      mode: 'ask_on_write'
      approvalRequest: WriteApprovalRequest
    }
  | {
      allowed: false
      decision: 'deny'
      reason: Exclude<ContextAccessReason, 'allowed' | 'requires_write_approval'>
      mode: BotConnectorPermissionMode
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

/**
 * Evaluates the 4-pill connector policy (`off | read | ask_on_write | auto_write`), GitHub
 * `allowedRepos`, non-owner isolation, and taint downgrade, recording every decision in `context_audit_log`.
 */
export function evaluateLiveConnectorPermission(
  input: LiveConnectorPolicyInput
): LiveConnectorPolicyResult {
  const { indexDb, approvalQueue } = resolvePolicyStore(input.contextRuntime)
  const grant = grantsOfBot(input.bot ?? input.botId, input.contextRuntime).find(
    input.botId,
    input.connector
  )
  const tainted = input.tainted === true

  const payload: Record<string, unknown> = {
    ...input.payload,
    ...(input.targetRepo ? { repo: input.targetRepo } : {})
  }
  const summary =
    input.summary ??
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
  let decision = evaluateBotConnectorAccess({
    botId: input.botId,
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
    isHighImpactGitHubWrite(input.connector, input.actionKind, writeAction)
  ) {
    decision = buildApprovalDecision(input, payload, summary)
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
    botId: input.botId,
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
    const approvalRequest: WriteApprovalRequest = approvalQueue
      ? approvalQueue.enqueue(decision.approvalRequest)
      : (() => {
          const created: WriteApprovalRequest = {
            ...decision.approvalRequest,
            id: randomUUID(),
            status: 'pending',
            createdAt: Date.now()
          }
          indexDb.saveApprovalRequest(created)
          return created
        })()
    return {
      allowed: false,
      decision: 'requires_approval',
      reason: 'requires_write_approval',
      mode: 'ask_on_write',
      approvalRequest
    }
  }
  return decision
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
      formatLiveConnectorDenialMessage(input, result.reason, result.approvalRequest.id),
      result.approvalRequest
    )
  }
  throw new LiveConnectorPolicyError(
    'connector_permission_denied',
    result.reason,
    formatLiveConnectorDenialMessage(input, result.reason)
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
