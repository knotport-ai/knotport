import { randomUUID } from 'node:crypto'
import {
  evaluateBotConnectorAccess,
  type ContextAccessReason,
  type ContextCallerContext,
  type ContextConnectorId,
  type ContextItem,
  type ContextQuery,
  type ContextWriteAction,
  type WriteApprovalRequest
} from '../../shared/context-adapters'
import { GITHUB_BROKER_MERGE_ACTION } from '../../shared/security/github-broker-contract'
import type { ContextWriteResult } from './context-adapter'
import type { ContextAdapterRegistry } from './context-adapter-registry'
import type { ContextApprovalQueue } from './context-approval-queue'
import type { ContextIndexDb, ContextSearchHit } from './context-index-db'

export type ContextSearchResponse =
  | { status: 'ok'; hits: ContextSearchHit[] }
  | { status: 'denied'; reason: ContextAccessReason }

export type ContextGetResponse =
  | { status: 'ok'; item: ContextItem | null }
  | { status: 'denied'; reason: ContextAccessReason }

export type ContextWriteResponse =
  | { status: 'executed'; result: ContextWriteResult }
  | { status: 'requires_approval'; approvalRequest: WriteApprovalRequest }
  | { status: 'denied'; reason: ContextAccessReason }

/**
 * Host-side enforcement layer: every Bot read/search/write call passes through
 * `evaluateBotConnectorAccess` before touching the index or any adapter.
 */
export class ContextDispatcher {
  constructor(
    private readonly indexDb: ContextIndexDb,
    private readonly registry: ContextAdapterRegistry,
    private readonly approvalQueue?: ContextApprovalQueue
  ) {}

  async contextSearch(params: {
    botId: string
    query: ContextQuery
    caller: ContextCallerContext
  }): Promise<ContextSearchResponse> {
    const requestedConnectors = this.resolveTargetConnectors(params.query.connectorIds)
    const allowedConnectors: ContextConnectorId[] = []
    let lastDenyReason: ContextAccessReason = 'connector_off'

    for (const connectorId of requestedConnectors) {
      const mode = this.indexDb.getBotPermission(params.botId, connectorId)
      const decision = evaluateBotConnectorAccess({
        botId: params.botId,
        connectorId,
        mode,
        operation: 'read',
        caller: params.caller
      })
      this.indexDb.recordAudit({
        id: randomUUID(),
        timestamp: Date.now(),
        botId: params.botId,
        connectorId,
        operation: 'read',
        decision: decision.decision,
        reason: decision.reason,
        callerIsOwner: params.caller.isOwner,
        purpose: params.query.purpose ?? params.caller.purpose
      })
      if (decision.allowed) {
        allowedConnectors.push(connectorId)
      } else {
        lastDenyReason = decision.reason
      }
    }

    if (allowedConnectors.length === 0) {
      return { status: 'denied', reason: lastDenyReason }
    }

    const hits = this.indexDb.search({
      ...params.query,
      connectorIds: allowedConnectors
    })
    return { status: 'ok', hits }
  }

  async contextGet(params: {
    botId: string
    connectorId: ContextConnectorId
    itemId: string
    accountId?: string
    caller: ContextCallerContext
  }): Promise<ContextGetResponse> {
    const mode = this.indexDb.getBotPermission(params.botId, params.connectorId)
    const decision = evaluateBotConnectorAccess({
      botId: params.botId,
      connectorId: params.connectorId,
      mode,
      operation: 'read',
      caller: params.caller
    })
    this.indexDb.recordAudit({
      id: randomUUID(),
      timestamp: Date.now(),
      botId: params.botId,
      connectorId: params.connectorId,
      operation: 'read',
      decision: decision.decision,
      reason: decision.reason,
      callerIsOwner: params.caller.isOwner,
      purpose: params.caller.purpose
    })

    if (!decision.allowed) {
      return { status: 'denied', reason: decision.reason }
    }

    const cached = this.indexDb.getItem(params.itemId)
    if (cached && cached.connectorId === params.connectorId) {
      return { status: 'ok', item: cached }
    }

    const adapter = this.registry.get(params.connectorId)
    if (adapter?.getItem && params.accountId) {
      const liveItem = await adapter.getItem(params.accountId, params.itemId)
      if (liveItem) {
        this.indexDb.upsertItems([liveItem])
      }
      return { status: 'ok', item: liveItem }
    }

    return { status: 'ok', item: null }
  }

  async contextWrite(params: {
    botId: string
    action: ContextWriteAction
    caller: ContextCallerContext
  }): Promise<ContextWriteResponse> {
    if (params.action.action === GITHUB_BROKER_MERGE_ACTION) {
      throw new Error('Request a pull request merge through the GitHub broker')
    }
    const permission = this.indexDb.getBotPermissionConfig(params.botId, params.action.connectorId)
    const decision = evaluateBotConnectorAccess({
      botId: params.botId,
      connectorId: params.action.connectorId,
      mode: permission.mode,
      allowedRepos: permission.allowedRepos,
      operation: 'write',
      caller: params.caller,
      writeAction: params.action
    })
    this.indexDb.recordAudit({
      id: randomUUID(),
      timestamp: Date.now(),
      botId: params.botId,
      connectorId: params.action.connectorId,
      operation: 'write',
      decision: decision.decision,
      reason: decision.reason,
      callerIsOwner: params.caller.isOwner,
      purpose: params.caller.purpose
    })

    if (decision.decision === 'deny') {
      return { status: 'denied', reason: decision.reason }
    }

    if (decision.decision === 'requires_approval') {
      const approvalRequest = this.approvalQueue
        ? this.approvalQueue.enqueue(decision.approvalRequest)
        : (() => {
            const created: WriteApprovalRequest = {
              ...decision.approvalRequest,
              id: randomUUID(),
              status: 'pending',
              createdAt: Date.now()
            }
            this.indexDb.saveApprovalRequest(created)
            return created
          })()
      return { status: 'requires_approval', approvalRequest }
    }

    const adapter = this.registry.get(params.action.connectorId)
    if (!adapter) {
      throw new Error(`Context adapter not registered: ${String(params.action.connectorId)}`)
    }
    const accountId = params.action.accountId ?? 'default'
    const result = await adapter.executeWrite(accountId, params.action, {
      ...(permission.allowedRepos !== undefined ? { allowedRepos: permission.allowedRepos } : {}),
      ...(permission.mode === 'auto_write' ? { requireRepoAllowlist: true } : {})
    })
    return { status: 'executed', result }
  }

  private resolveTargetConnectors(
    requested?: readonly ContextConnectorId[]
  ): readonly ContextConnectorId[] {
    if (requested && requested.length > 0) {
      return requested
    }
    return this.registry.list().map((adapter) => adapter.id)
  }
}
