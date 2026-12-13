import { describe, expect, it, vi } from 'vitest'
import type { ContextAdapter } from './context-adapter'
import { ContextAdapterRegistry } from './context-adapter-registry'
import { ContextApprovalQueue } from './context-approval-queue'
import { ContextDispatcher } from './context-dispatcher'
import { ContextIndexDb } from './context-index-db'
import { ContextVault } from './context-vault'

function createStubAdapter(executeWriteImpl?: ContextAdapter['executeWrite']): {
  adapter: ContextAdapter
  executeWrite: ReturnType<typeof vi.fn<ContextAdapter['executeWrite']>>
} {
  const executeWrite = vi.fn<ContextAdapter['executeWrite']>(
    executeWriteImpl ??
      (async () => ({ ok: true, itemId: 'github:acme:comment:1', data: { commentId: 1 } }))
  )
  const adapter: ContextAdapter = {
    id: 'github',
    displayName: 'GitHub',
    capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
    connect: async () => ({
      connectorId: 'github',
      accountId: 'acme',
      accountLabel: 'acme',
      status: 'connected'
    }),
    disconnect: async () => {},
    status: async () => [],
    syncIncremental: async () => ({ items: [], deletedIds: [], nextCursor: null, hasMore: false }),
    executeWrite
  }
  return { adapter, executeWrite }
}

describe('ContextApprovalQueue', () => {
  it('enqueues ask_on_write requests, executes exactly once on owner approval, and records audit', async () => {
    const db = new ContextIndexDb(':memory:')
    const vault = new ContextVault({ cipher: null, allowPlaintextFallback: true })
    const registry = new ContextAdapterRegistry(db, vault)
    const { adapter, executeWrite } = createStubAdapter()
    registry.register(adapter)

    const queue = new ContextApprovalQueue({ indexDb: db, registry })
    const dispatcher = new ContextDispatcher(db, registry, queue)

    db.setBotPermission('bot-release', 'github', 'ask_on_write')

    const writeResponse = await dispatcher.contextWrite({
      botId: 'bot-release',
      caller: { isOwner: true },
      action: {
        connectorId: 'github',
        accountId: 'acme',
        action: 'comment_issue',
        payload: { owner: 'acme', repo: 'knotport', issueNumber: 12, body: 'Ready to merge' },
        summary: 'Comment on acme/knotport#12'
      }
    })

    expect(writeResponse.status).toBe('requires_approval')
    if (writeResponse.status !== 'requires_approval') {
      throw new Error('Expected requires_approval')
    }
    expect(executeWrite).not.toHaveBeenCalled()

    // Simulate restart by instantiating a fresh queue backed by the same SQLite DB.
    const reloadedQueue = new ContextApprovalQueue({ indexDb: db, registry })
    const pending = reloadedQueue.listPendingApprovals()
    expect(pending).toHaveLength(1)
    expect(pending[0].id).toBe(writeResponse.approvalRequest.id)

    const approval = await reloadedQueue.approveWriteRequest({
      requestId: writeResponse.approvalRequest.id,
      caller: { isOwner: true }
    })
    expect(approval.status).toBe('executed')
    expect(executeWrite).toHaveBeenCalledTimes(1)

    // Idempotency: approving a second time never executes the write again.
    const duplicate = await reloadedQueue.approveWriteRequest({
      requestId: writeResponse.approvalRequest.id,
      caller: { isOwner: true }
    })
    expect(duplicate.status).toBe('already_resolved')
    expect(executeWrite).toHaveBeenCalledTimes(1)

    const audits = db.listAuditLogs('bot-release', 10)
    expect(audits.some((entry) => entry.purpose?.startsWith('approved_write:'))).toBe(true)

    db.close()
  })

  it('blocks execution on rejectWriteRequest and records rejection reason', async () => {
    const db = new ContextIndexDb(':memory:')
    const vault = new ContextVault({ cipher: null, allowPlaintextFallback: true })
    const registry = new ContextAdapterRegistry(db, vault)
    const { adapter, executeWrite } = createStubAdapter()
    registry.register(adapter)

    const queue = new ContextApprovalQueue({ indexDb: db, registry })
    const req = queue.enqueue({
      botId: 'bot-triage',
      connectorId: 'github',
      accountId: 'acme',
      action: 'create_issue',
      payload: { owner: 'acme', repo: 'knotport', title: 'Draft issue' },
      summary: 'Create issue in acme/knotport'
    })

    const rejected = queue.rejectWriteRequest({
      requestId: req.id,
      caller: { isOwner: true },
      reason: 'Duplicate ticket'
    })
    expect(rejected.status).toBe('rejected')
    if (rejected.status === 'rejected') {
      expect(rejected.request.rejectionReason).toBe('Duplicate ticket')
    }
    expect(executeWrite).not.toHaveBeenCalled()

    // Attempting to approve after rejection never executes.
    const afterReject = await queue.approveWriteRequest({
      requestId: req.id,
      caller: { isOwner: true }
    })
    expect(afterReject.status).toBe('already_resolved')
    expect(executeWrite).not.toHaveBeenCalled()

    db.close()
  })

  it('rejects expired requests and unauthorized non-owner callers without executing', async () => {
    const db = new ContextIndexDb(':memory:')
    const vault = new ContextVault({ cipher: null, allowPlaintextFallback: true })
    const registry = new ContextAdapterRegistry(db, vault)
    const { adapter, executeWrite } = createStubAdapter()
    registry.register(adapter)

    const queue = new ContextApprovalQueue({ indexDb: db, registry, defaultTtlMs: 1_000 })
    const createdAt = 1_700_000_000_000
    const req = queue.enqueue({
      botId: 'bot-triage',
      connectorId: 'github',
      accountId: 'acme',
      action: 'comment_issue',
      payload: { owner: 'acme', repo: 'knotport', issueNumber: 1, body: 'Hi' },
      summary: 'Comment on #1',
      createdAt,
      expiresAt: createdAt + 1_000
    })

    // Non-owner / group / sandbox callers can never approve or reject.
    const nonOwnerApprove = await queue.approveWriteRequest({
      requestId: req.id,
      caller: { isOwner: false },
      now: createdAt + 100
    })
    expect(nonOwnerApprove.status).toBe('unauthorized')

    const groupApprove = await queue.approveWriteRequest({
      requestId: req.id,
      caller: { isOwner: true, isGroup: true },
      now: createdAt + 100
    })
    expect(groupApprove.status).toBe('unauthorized')

    const nonOwnerReject = queue.rejectWriteRequest({
      requestId: req.id,
      caller: { isOwner: false },
      now: createdAt + 100
    })
    expect(nonOwnerReject.status).toBe('unauthorized')
    expect(executeWrite).not.toHaveBeenCalled()

    // Expired request cannot be executed even by owner.
    const expiredApprove = await queue.approveWriteRequest({
      requestId: req.id,
      caller: { isOwner: true },
      now: createdAt + 2_000
    })
    expect(expiredApprove.status).toBe('expired')
    expect(executeWrite).not.toHaveBeenCalled()

    db.close()
  })
})
