import { randomUUID } from 'node:crypto'
import type {
  ContextAccessReason,
  ContextCallerContext,
  WriteApprovalRequest
} from '../../shared/context-adapters/types'
import { redactCredentialTokens } from '../../shared/security/credential-redaction'
import {
  ApprovedWriteRefusal,
  executeApprovedWrite,
  type ApprovedWriteExecutorDeps
} from './approved-write-executor'
import { ApprovalSettlementWaiters } from './approval-settlement-waiters'
import { approvedWriteHost, type ApprovedWriteHost } from './approved-write-host'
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
  /** Tests hand one in; otherwise the running host's. */
  host?: ApprovedWriteHost
  replayers?: ApprovedWriteExecutorDeps['replayers']
}

/** Where the owner answered from, kept in the audit log. */
export type ApprovalAnswerDevice = 'desktop' | 'phone'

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
  private readonly settlements = new ApprovalSettlementWaiters()

  constructor(private readonly options: ContextApprovalQueueOptions) {
    this.indexDb = options.indexDb
    this.registry = options.registry
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_APPROVAL_TTL_MS
    for (const existing of this.indexDb.listApprovalRequests(undefined, 'pending')) {
      this.pendingCache.set(existing.id, existing)
    }
  }

  private get host(): ApprovedWriteHost | null {
    return this.options.host ?? approvedWriteHost()
  }

  enqueue(input: EnqueueApprovalInput): WriteApprovalRequest {
    const createdAt = input.createdAt ?? Date.now()
    const request: WriteApprovalRequest = {
      ...input,
      id: input.id ?? randomUUID(),
      status: 'pending',
      createdAt,
      expiresAt: input.expiresAt ?? createdAt + this.defaultTtlMs
    }
    this.indexDb.saveApprovalRequest(request)
    this.pendingCache.set(request.id, request)
    this.host?.asked(request)
    return request
  }

  /** Every way a request ends goes through here once, so its waiters and its asker hear it. */
  private settle(request: WriteApprovalRequest): void {
    this.pendingCache.delete(request.id)
    this.settlements.settled(request.id)
    this.host?.settled(request)
  }

  private expire(request: WriteApprovalRequest, now: number): WriteApprovalRequest {
    const claimed = this.indexDb.transitionApprovalStatus(request.id, 'pending', 'expired', now)
    this.pendingCache.delete(request.id)
    const expired = this.indexDb.getApprovalRequest(request.id) ?? {
      ...request,
      status: 'expired' as const,
      resolvedAt: now
    }
    if (claimed) {
      this.settle(expired)
    }
    return expired
  }

  /** The request once it ended, or as it stands when `waitMs` runs out or `signal` aborts. */
  async waitForSettlement(
    requestId: string,
    waitMs: number,
    signal?: AbortSignal
  ): Promise<WriteApprovalRequest | null> {
    const deadline = Date.now() + waitMs
    for (;;) {
      const now = Date.now()
      const stored = this.indexDb.getApprovalRequest(requestId)
      const latest =
        stored?.status === 'pending' && stored.expiresAt !== undefined && now >= stored.expiresAt
          ? this.expire(stored, now)
          : stored
      const waiting = latest?.status === 'pending' || latest?.status === 'approved'
      if (!waiting || now >= deadline || signal?.aborted) {
        return latest
      }
      await this.settlements.next(requestId, deadline - now, signal)
    }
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
        this.expire(request, now)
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
    approvedVia?: ApprovalAnswerDevice
  }): Promise<ApproveWriteResult> {
    const now = params.now ?? Date.now()
    const existing = this.getRequest(params.requestId)

    if (!isAuthorizedOwnerCaller(params.caller)) {
      if (existing) {
        this.auditAnswer(existing, `approval_attempt:${existing.id}`, now, 'non_owner_denied')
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
      return { status: 'expired', request: this.expire(existing, now) }
    }

    const claimed = this.indexDb.transitionApprovalStatus(existing.id, 'pending', 'approved', now)
    if (!claimed) {
      this.pendingCache.delete(existing.id)
      const latest = this.indexDb.getApprovalRequest(existing.id) ?? existing
      return { status: 'already_resolved', request: latest }
    }

    this.inFlight.add(existing.id)
    this.pendingCache.delete(existing.id)

    const via = params.approvedVia ? ` | via=${params.approvedVia}` : ''
    try {
      // From the table, never the cached copy: the digest must be checked against what is stored.
      const stored = this.indexDb.getApprovalRequest(existing.id) ?? existing
      const result = await executeApprovedWrite(
        { ...stored, status: 'approved' },
        {
          indexDb: this.indexDb,
          registry: this.registry,
          host: this.host,
          ...(this.options.replayers ? { replayers: this.options.replayers } : {})
        }
      )
      const completedAt = Date.now()
      this.indexDb.resolveApprovalRequest(existing.id, 'executed', completedAt, {
        executionResult: result.data
      })
      this.auditAnswer(existing, `approved_write:${existing.id}${via}`, completedAt)
      const updated = this.indexDb.getApprovalRequest(existing.id) ?? {
        ...existing,
        status: 'executed' as const,
        resolvedAt: completedAt,
        executionResult: result.data
      }
      this.settle(updated)
      return { status: 'executed', request: updated, result }
    } catch (error) {
      const failedAt = Date.now()
      const message = redactCredentialTokens(error instanceof Error ? error.message : String(error))
      this.indexDb.resolveApprovalRequest(existing.id, 'failed', failedAt, {
        executionError: message
      })
      this.auditAnswer(
        existing,
        `approved_write_failed:${existing.id}${via}`,
        failedAt,
        error instanceof ApprovedWriteRefusal ? error.reason : 'allowed'
      )
      const updated = this.indexDb.getApprovalRequest(existing.id) ?? {
        ...existing,
        status: 'failed' as const,
        resolvedAt: failedAt,
        executionError: message
      }
      this.settle(updated)
      return { status: 'failed', request: updated, error: message }
    } finally {
      this.inFlight.delete(existing.id)
    }
  }

  private auditAnswer(
    request: WriteApprovalRequest,
    purpose: string,
    timestamp: number,
    reason: ContextAccessReason = 'allowed'
  ): void {
    this.indexDb.recordAudit({
      id: randomUUID(),
      timestamp,
      botId: request.botId,
      principalType: request.principalType,
      connectorId: request.connectorId,
      operation: 'write',
      decision: reason === 'allowed' ? 'allow' : 'deny',
      reason,
      callerIsOwner: reason !== 'non_owner_denied',
      purpose
    })
  }

  rejectWriteRequest(params: {
    requestId: string
    caller: ContextCallerContext
    version?: number
    reason?: string
    now?: number
    approvedVia?: ApprovalAnswerDevice
  }): RejectWriteResult {
    const now = params.now ?? Date.now()
    const existing = this.getRequest(params.requestId)

    if (!isAuthorizedOwnerCaller(params.caller)) {
      if (existing) {
        this.auditAnswer(existing, `rejection_attempt:${existing.id}`, now, 'non_owner_denied')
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
    const via = params.approvedVia ? ` | via=${params.approvedVia}` : ''
    this.auditAnswer(
      existing,
      `rejected_write:${existing.id}${params.reason ? `:${params.reason}` : ''}${via}`,
      now,
      'requires_write_approval'
    )

    const updated = this.indexDb.getApprovalRequest(existing.id) ?? {
      ...existing,
      status: 'rejected' as const,
      resolvedAt: now,
      rejectionReason: params.reason
    }
    this.settle(updated)
    return { status: 'rejected', request: updated }
  }
}
