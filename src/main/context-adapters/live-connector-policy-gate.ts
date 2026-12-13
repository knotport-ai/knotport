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
import {
  getContextAdapterRuntime,
  peekContextAdapterRuntime,
  type ContextAdapterRuntime
} from './context-adapter-runtime'
import { ContextIndexDb } from './context-index-db'
import {
  formatLiveConnectorDenialMessage,
  parseGitHubTargetRepo
} from './live-connector-policy-helpers'

export { parseGitHubTargetRepo }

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
  /** Honors existing legacy owner-bot grants when no explicit 4-pill row exists yet. */
  legacyAllowed?: boolean
  contextRuntime?: Pick<ContextAdapterRuntime, 'indexDb'> &
    Partial<Pick<ContextAdapterRuntime, 'approvalQueue'>>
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

let testFallbackIndexDb: ContextIndexDb | null = null

function resolvePolicyStore(
  override?: LiveConnectorPolicyInput['contextRuntime']
): Pick<ContextAdapterRuntime, 'indexDb'> & Partial<Pick<ContextAdapterRuntime, 'approvalQueue'>> {
  if (override) {
    return override
  }
  const active = peekContextAdapterRuntime()
  if (active) {
    return active
  }
  if (process.env.VITEST === 'true') {
    if (!testFallbackIndexDb) {
      testFallbackIndexDb = new ContextIndexDb(':memory:')
    }
    return { indexDb: testFallbackIndexDb }
  }
  return getContextAdapterRuntime()
}

export function _resetLiveConnectorPolicyTestFallbackForTests(): void {
  testFallbackIndexDb?.close()
  testFallbackIndexDb = null
}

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
  const explicit = indexDb.findBotPermissionConfig(input.botId, input.connector)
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

  let decision: ContextAccessDecision
  if (input.actsFor === 'non_owner') {
    decision = evaluateBotConnectorAccess({
      botId: input.botId,
      connectorId: input.connector,
      mode: explicit?.mode ?? 'off',
      allowedRepos: explicit?.allowedRepos,
      operation: input.operation,
      caller: { isOwner: false, purpose: input.actionKind },
      writeAction
    })
  } else if (explicit !== null) {
    const effectiveMode: BotConnectorPermissionMode =
      tainted && explicit.mode === 'auto_write' ? 'ask_on_write' : explicit.mode
    decision = evaluateBotConnectorAccess({
      botId: input.botId,
      connectorId: input.connector,
      mode: effectiveMode,
      allowedRepos: explicit.allowedRepos,
      operation: input.operation,
      caller: { isOwner: true, purpose: input.actionKind },
      writeAction
    })
    if (
      decision.decision === 'allow' &&
      input.operation === 'write' &&
      isHighImpactGitHubWrite(input.connector, input.actionKind, writeAction)
    ) {
      decision = buildApprovalDecision(input, payload, summary)
    }
  } else if (input.legacyAllowed === true) {
    const mustAsk =
      input.operation === 'write' &&
      (tainted || isHighImpactGitHubWrite(input.connector, input.actionKind, writeAction))
    decision = mustAsk
      ? buildApprovalDecision(input, payload, summary)
      : { allowed: true, decision: 'allow', reason: 'allowed', mode: 'auto_write' }
  } else {
    decision = evaluateBotConnectorAccess({
      botId: input.botId,
      connectorId: input.connector,
      mode: 'off',
      operation: input.operation,
      caller: { isOwner: true, purpose: input.actionKind },
      writeAction
    })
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

/** Checks if an explicit 4-pill policy row is configured for `(botId, connector)`. */
export function hasExplicitBotConnectorPermission(
  botId: string,
  connector: ContextConnectorId,
  contextRuntime?: LiveConnectorPolicyInput['contextRuntime']
): boolean {
  return (
    resolvePolicyStore(contextRuntime).indexDb.findBotPermissionConfig(botId, connector) !== null
  )
}
