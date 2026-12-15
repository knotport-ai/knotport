import { randomUUID } from 'node:crypto'
import type {
  ContextCallerContext,
  ContextWriteAction,
  WriteApprovalRequest
} from '../../shared/context-adapters/types'
import { GITHUB_BROKER_MERGE_ACTION } from '../../shared/security/github-broker-contract'
import type { ContextWriteResult } from './context-adapter'
import type { ContextAdapterRegistry } from './context-adapter-registry'
import type { ContextIndexDb } from './context-index-db'

const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000

export type ApproveWriteResult =
  | { status: 'executed'; request: WriteApprovalRequest; result: ContextWriteResult }
  | { status: 'failed'; request: WriteApprovalRequest; error: string }
  | { status: 'expired'; request: WriteApprovalRequest }
  | { status: 'already_resolved'; request: WriteApprovalRequest }
  | { status: 'not_found' }
  | { status: 'unauthorized'; error: string }

export type RejectWriteResult =
  | { status: 'rejected'; request: WriteApprovalRequest }
  | { status: 'already_resolved'; request: WriteApprovalRequest }
  | { status: 'not_found' }
  | { status: 'unauthorized'; error: string }

export type EnqueueApprovalInput = Omit<
  WriteApprovalRequest,
  'id' | 'status' | 'createdAt' | 'expiresAt'
> & {
  id?: string
  createdAt?: number
  expiresAt?: number
}

export type ContextApprovalQueueOptions = {
  indexDb: ContextIndexDb
  registry: ContextAdapterRegistry
  defaultTtlMs?: number
}

function isAuthorizedOwnerCaller(caller: ContextCallerContext): boolean {
  return caller.isOwner === true && caller.isGroup !== true && caller.isExternalSandbox !== true
}

/**
 * Durable in-memory + SQLite approval queue for `ask_on_write` write requests.
 * Enforces owner-only approval/rejection, expiration, and single-execution idempotency.
 */
export class ContextApprovalQueue {
  private readonly indexDb: ContextIndexDb
  private readonly registry: ContextAdapterRegistry
  private readonly defaultTtlMs: number
  private readonly pendingCache = new Map<string, WriteApprovalRequest>()
  private readonly inFlight = new Set<string>()

  constructor(options: ContextApprovalQueueOptions) {
    this.indexDb = options.indexDb
    this.registry = options.registry
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_APPROVAL_TTL_MS
    for (const existing of this.indexDb.listApprovalRequests(undefined, 'pending')) {
      this.pendingCache.set(existing.id, existing)
    }
  }

  enqueue(input: EnqueueApprovalInput): WriteApprovalRequest {
    const createdAt = input.createdAt ?? Date.now()
    const request: WriteApprovalRequest = {
      id: input.id ?? randomUUID(),
      botId: input.botId,
      connectorId: input.connectorId,
      accountId: input.accountId,
      action: input.action,
      payload: input.payload,
      summary: input.summary,
      idempotencyKey: input.idempotencyKey,
      status: 'pending',
      createdAt,
      expiresAt: input.expiresAt ?? createdAt + this.defaultTtlMs
    }
    this.indexDb.saveApprovalRequest(request)
    this.pendingCache.set(request.id, request)
    return request
  }

  getRequest(requestId: string): WriteApprovalRequest | null {
    return this.pendingCache.get(requestId) ?? this.indexDb.getApprovalRequest(requestId)
  }

  listPendingApprovals(options?: { botId?: string; now?: number }): WriteApprovalRequest[] {
    const now = options?.now ?? Date.now()
    const rows = this.indexDb.listApprovalRequests(options?.botId, 'pending')
    const active: WriteApprovalRequest[] = []
    for (const request of rows) {
      if (request.expiresAt !== undefined && now >= request.expiresAt) {
        this.indexDb.resolveApprovalRequest(request.id, 'expired', now)
        this.pendingCache.delete(request.id)
        continue
      }
      this.pendingCache.set(request.id, request)
      active.push(request)
    }
    return active
  }

  async approveWriteRequest(params: {
    requestId: string
    caller: ContextCallerContext
    version?: number
    now?: number
  }): Promise<ApproveWriteResult> {
    const now = params.now ?? Date.now()
    const existing = this.getRequest(params.requestId)

    if (!isAuthorizedOwnerCaller(params.caller)) {
      if (existing) {
        this.indexDb.recordAudit({
          id: randomUUID(),
          timestamp: now,
          botId: existing.botId,
          connectorId: existing.connectorId,
          operation: 'write',
          decision: 'deny',
          reason: 'non_owner_denied',
          callerIsOwner: false,
          purpose: `approval_attempt:${existing.id}`
        })
      }
      return {
        status: 'unauthorized',
        error: 'Only the host owner may approve write requests'
      }
    }

    if (!existing) {
      return { status: 'not_found' }
    }

    if (params.version !== undefined && existing.createdAt !== params.version) {
      return { status: 'already_resolved', request: existing }
    }

    if (this.inFlight.has(existing.id) || existing.status !== 'pending') {
      const latest = this.indexDb.getApprovalRequest(existing.id) ?? existing
      return { status: 'already_resolved', request: latest }
    }

    if (existing.expiresAt !== undefined && now >= existing.expiresAt) {
      this.indexDb.resolveApprovalRequest(existing.id, 'expired', now)
      this.pendingCache.delete(existing.id)
      const expired = this.indexDb.getApprovalRequest(existing.id) ?? {
        ...existing,
        status: 'expired' as const,
        resolvedAt: now
      }
      return { status: 'expired', request: expired }
    }

    const claimed = this.indexDb.transitionApprovalStatus(existing.id, 'pending', 'approved', now)
    if (!claimed) {
      this.pendingCache.delete(existing.id)
      const latest = this.indexDb.getApprovalRequest(existing.id) ?? existing
      return { status: 'already_resolved', request: latest }
    }

    this.inFlight.add(existing.id)
    this.pendingCache.delete(existing.id)

    try {
      const result = await this.executeApprovedRequest(existing)
      const completedAt = Date.now()
      this.indexDb.resolveApprovalRequest(existing.id, 'executed', completedAt, {
        executionResult: result.data
      })
      this.indexDb.recordAudit({
        id: randomUUID(),
        timestamp: completedAt,
        botId: existing.botId,
        connectorId: existing.connectorId,
        operation: 'write',
        decision: 'allow',
        reason: 'allowed',
        callerIsOwner: true,
        purpose: `approved_write:${existing.id}`
      })
      const updated = this.indexDb.getApprovalRequest(existing.id) ?? {
        ...existing,
        status: 'executed' as const,
        resolvedAt: completedAt,
        executionResult: result.data
      }
      return { status: 'executed', request: updated, result }
    } catch (error) {
      const failedAt = Date.now()
      const message = error instanceof Error ? error.message : String(error)
      this.indexDb.resolveApprovalRequest(existing.id, 'failed', failedAt, {
        executionError: message
      })
      this.indexDb.recordAudit({
        id: randomUUID(),
        timestamp: failedAt,
        botId: existing.botId,
        connectorId: existing.connectorId,
        operation: 'write',
        decision: 'allow',
        reason: 'allowed',
        callerIsOwner: true,
        purpose: `approved_write_failed:${existing.id}`
      })
      const updated = this.indexDb.getApprovalRequest(existing.id) ?? {
        ...existing,
        status: 'failed' as const,
        resolvedAt: failedAt,
        executionError: message
      }
      return { status: 'failed', request: updated, error: message }
    } finally {
      this.inFlight.delete(existing.id)
    }
  }

  private async executeApprovedRequest(
    existing: WriteApprovalRequest
  ): Promise<ContextWriteResult> {
    if (existing.connectorId === 'github' && existing.action === GITHUB_BROKER_MERGE_ACTION) {
      const { executeApprovedGithubBrokerMerge } =
        await import('../security/github-broker-merge.js')
      return await executeApprovedGithubBrokerMerge({ ...existing, status: 'approved' })
    }
    const adapter = this.registry.get(existing.connectorId)
    if (!adapter) {
      throw new Error(`Context adapter not registered: ${String(existing.connectorId)}`)
    }
    const accountId = existing.accountId ?? 'default'
    const writeAction: ContextWriteAction = {
      connectorId: existing.connectorId,
      accountId,
      action: existing.action,
      payload: existing.payload,
      summary: existing.summary,
      idempotencyKey: existing.idempotencyKey ?? existing.id
    }
    return await adapter.executeWrite(accountId, writeAction)
  }

  rejectWriteRequest(params: {
    requestId: string
    caller: ContextCallerContext
    version?: number
    reason?: string
    now?: number
  }): RejectWriteResult {
    const now = params.now ?? Date.now()
    const existing = this.getRequest(params.requestId)

    if (!isAuthorizedOwnerCaller(params.caller)) {
      if (existing) {
        this.indexDb.recordAudit({
          id: randomUUID(),
          timestamp: now,
          botId: existing.botId,
          connectorId: existing.connectorId,
          operation: 'write',
          decision: 'deny',
          reason: 'non_owner_denied',
          callerIsOwner: false,
          purpose: `rejection_attempt:${existing.id}`
        })
      }
      return {
        status: 'unauthorized',
        error: 'Only the host owner may reject write requests'
      }
    }

    if (!existing) {
      return { status: 'not_found' }
    }

    if (params.version !== undefined && existing.createdAt !== params.version) {
      return { status: 'already_resolved', request: existing }
    }

    if (this.inFlight.has(existing.id) || existing.status !== 'pending') {
      const latest = this.indexDb.getApprovalRequest(existing.id) ?? existing
      return { status: 'already_resolved', request: latest }
    }

    const claimed = this.indexDb.transitionApprovalStatus(existing.id, 'pending', 'rejected', now)
    if (!claimed) {
      this.pendingCache.delete(existing.id)
      const latest = this.indexDb.getApprovalRequest(existing.id) ?? existing
      return { status: 'already_resolved', request: latest }
    }

    this.pendingCache.delete(existing.id)
    this.indexDb.resolveApprovalRequest(existing.id, 'rejected', now, {
      rejectionReason: params.reason
    })
    this.indexDb.recordAudit({
      id: randomUUID(),
      timestamp: now,
      botId: existing.botId,
      connectorId: existing.connectorId,
      operation: 'write',
      decision: 'deny',
      reason: 'requires_write_approval',
      callerIsOwner: true,
      purpose: params.reason
        ? `rejected_write:${existing.id}:${params.reason}`
        : `rejected_write:${existing.id}`
    })

    const updated = this.indexDb.getApprovalRequest(existing.id) ?? {
      ...existing,
      status: 'rejected' as const,
      resolvedAt: now,
      rejectionReason: params.reason
    }
    return { status: 'rejected', request: updated }
  }
}
