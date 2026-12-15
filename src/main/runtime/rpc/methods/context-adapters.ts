import {
  ContextAdaptersApproveWriteRequestParams,
  ContextAdaptersConnectConnectorParams,
  ContextAdaptersDisconnectConnectorParams,
  ContextAdaptersGetBotPermissionsParams,
  ContextAdaptersListAuditLogsParams,
  ContextAdaptersListConnectionsParams,
  ContextAdaptersListPendingApprovalsParams,
  ContextAdaptersRejectWriteRequestParams,
  ContextAdaptersSearchParams,
  ContextAdaptersSetBotPermissionParams,
  ContextAdaptersSyncConnectorParams
} from '../../../../shared/rpc-contract/context-adapters-params'
import { getContextAdapterRuntime } from '../../../context-adapters/context-adapter-runtime'
import { connectContextConnector } from '../../../context-adapters/context-connector-connect'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { ownerOnly } from './bots-caller-gates'

function assertLocalOwnerCaller(ctx: RpcContext, actionLabel: string): void {
  const refusal = `Only the local host owner may ${actionLabel}`
  ownerOnly(ctx, refusal)
  if (
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.callerScope !== undefined ||
    ctx.pairedDeviceId !== undefined ||
    ctx.caller?.kind === 'paired-device' ||
    ctx.plugin !== undefined
  ) {
    throw new InvalidArgumentError(refusal)
  }
}

export const CONTEXT_ADAPTER_METHODS = [
  defineMethod({
    name: 'contextAdapters.listConnections',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersListConnectionsParams,
    handler: async () => {
      const runtime = getContextAdapterRuntime()
      return {
        connections: await runtime.registry.listConnections()
      }
    }
  }),
  defineMethod({
    name: 'contextAdapters.getBotPermissions',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersGetBotPermissionsParams,
    handler: async (params) => {
      const runtime = getContextAdapterRuntime()
      return {
        permissions: runtime.indexDb.getBotPermissions(params.botId)
      }
    }
  }),
  defineMethod({
    name: 'contextAdapters.setBotPermission',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersSetBotPermissionParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'change bot connector permissions')
      const runtime = getContextAdapterRuntime()
      const record = runtime.indexDb.setBotPermission(
        params.botId,
        params.connectorId,
        params.mode,
        undefined,
        params.allowedRepos !== undefined ? { allowedRepos: params.allowedRepos } : undefined
      )
      return { permission: record }
    }
  }),
  defineMethod({
    name: 'contextAdapters.connectConnector',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersConnectConnectorParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'connect context connectors')
      const runtime = getContextAdapterRuntime()
      return await connectContextConnector(runtime, params)
    }
  }),
  defineMethod({
    name: 'contextAdapters.syncConnector',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersSyncConnectorParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'sync context connectors')
      const runtime = getContextAdapterRuntime()
      return await runtime.registry.syncAccount(params.connectorId, params.accountId)
    }
  }),
  defineMethod({
    name: 'contextAdapters.disconnectConnector',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersDisconnectConnectorParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'disconnect context connectors')
      const runtime = getContextAdapterRuntime()
      await runtime.registry.disconnectAccount(params.connectorId, params.accountId)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'contextAdapters.search',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersSearchParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'search across connected context')
      const runtime = getContextAdapterRuntime()
      return {
        hits: runtime.indexDb.search({
          query: params.query,
          connectorIds: params.connectorIds,
          accountId: params.accountId,
          kind: params.kind,
          after: params.after,
          before: params.before,
          limit: params.limit
        })
      }
    }
  }),
  defineMethod({
    name: 'contextAdapters.listPendingApprovals',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersListPendingApprovalsParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'list pending write approvals')
      const runtime = getContextAdapterRuntime()
      return {
        approvals: runtime.approvalQueue.listPendingApprovals({ botId: params.botId })
      }
    }
  }),
  defineMethod({
    name: 'contextAdapters.approveWriteRequest',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersApproveWriteRequestParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'approve write requests')
      const runtime = getContextAdapterRuntime()
      return await runtime.approvalQueue.approveWriteRequest({
        requestId: params.requestId,
        version: params.version,
        caller: { isOwner: true }
      })
    }
  }),
  defineMethod({
    name: 'contextAdapters.rejectWriteRequest',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersRejectWriteRequestParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'reject write requests')
      const runtime = getContextAdapterRuntime()
      return runtime.approvalQueue.rejectWriteRequest({
        requestId: params.requestId,
        version: params.version,
        caller: { isOwner: true },
        reason: params.reason
      })
    }
  }),
  defineMethod({
    name: 'contextAdapters.listAuditLogs',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersListAuditLogsParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'read context security audit logs')
      const runtime = getContextAdapterRuntime()
      return {
        logs: runtime.indexDb.listAuditLogs(params.botId, params.limit)
      }
    }
  })
] as const
