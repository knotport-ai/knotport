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
import { APPLE_GRANT_MODES, isAppleSource } from '../../../../shared/bots/apple-events'
import { HOST_MCP_CONNECTOR } from '../../../context-adapters/connector-grants'
import { appleConnected, isSharedAppleSource } from '../../../context-adapters/shared-connections'
import {
  ConnectorGrantRefusal,
  toPermissionRecord,
  type ConnectorGrantStore
} from '../../../context-adapters/connector-grant-store'
import {
  grantsOfBot,
  refreshBotGrantFields
} from '../../../context-adapters/connector-policy-store'
import { forgetConnectorAccount } from '../../../security/egress-proxy-context-vault'
import { connectContextConnector } from '../../../context-adapters/context-connector-connect'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import type { ApprovalAnswerDevice } from '../../../context-adapters/context-approval-queue'
import { approvalOwnerView } from '../../../context-adapters/write-approval-owner-view'
import { ownerOnly, ownerOrOwnPhoneOnly } from './bots-caller-gates'
import { ACCOUNT_USAGE_METHODS } from './connections'

function assertLocalOwnerCaller(ctx: RpcContext, actionLabel: string): void {
  const refusal = `Only the local host owner may ${actionLabel}`
  ownerOnly(ctx, refusal)
  if (
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.callerScope !== undefined ||
    ctx.pairedDeviceId !== undefined ||
    ctx.caller?.kind === 'paired-device' ||
    ctx.caller?.kind === 'approved-write' ||
    ctx.caller?.kind === 'mcp-hub' ||
    ctx.plugin !== undefined
  ) {
    throw new InvalidArgumentError(refusal)
  }
}

function ownerGrant<T>(write: () => T): T {
  try {
    return write()
  } catch (error) {
    throw error instanceof ConnectorGrantRefusal ? new InvalidArgumentError(error.message) : error
  }
}

/**
 * Mac data already connected for some bot may be turned on for another where the owner manages access:
 * the window itself, never a command, which an agent's shell could run. Contacts are only ever read,
 * nothing skips the Mac's own question before a change, and a bot shared with a teammate gets none.
 */
function mayTurnAppleOn(
  grants: ConnectorGrantStore,
  { botId, connectorId, mode }: { botId: string; connectorId: string; mode: string },
  ctx: RpcContext
): boolean {
  const bot = ctx.runtime.bots.list().find(({ id }) => id === botId)
  return (
    ctx.caller?.kind === 'desktop' &&
    bot !== undefined &&
    !bot.shareViewer &&
    !bot.shares?.length &&
    isSharedAppleSource(connectorId) &&
    mode === APPLE_GRANT_MODES[connectorId] &&
    appleConnected(grants, connectorId)
  )
}

/** The owner's window, or the owner's own phone; both answer the same waiting requests. */
function assertOwnerOrOwnPhone(ctx: RpcContext, actionLabel: string): ApprovalAnswerDevice {
  const refusal = `Only the host owner may ${actionLabel}`
  ownerOrOwnPhoneOnly(ctx, refusal)
  const phone = ctx.pairedDeviceId !== undefined || ctx.caller?.kind === 'paired-device'
  if (
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.plugin !== undefined ||
    // An approved or hub call runs with the owner's reach, and must never approve the next one.
    ctx.caller?.kind === 'approved-write' ||
    ctx.caller?.kind === 'mcp-hub'
  ) {
    throw new InvalidArgumentError(refusal)
  }
  return phone ? 'phone' : 'desktop'
}

export const CONTEXT_ADAPTER_METHODS = [
  ...ACCOUNT_USAGE_METHODS,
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
      const grants = grantsOfBot(params.botId)
      return { permissions: grants.list(params.botId).map(toPermissionRecord) }
    }
  }),
  defineMethod({
    name: 'contextAdapters.setBotPermission',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersSetBotPermissionParams,
    handler: async (params, ctx) => {
      assertLocalOwnerCaller(ctx, 'change bot connector permissions')
      if (params.connectorId === HOST_MCP_CONNECTOR) {
        // That switch also ends running chats' relay access, which a row alone would not.
        throw new InvalidArgumentError("Change MCP servers from the bot's own settings.")
      }
      const grants = grantsOfBot(params.botId)
      if (
        isAppleSource(params.connectorId) &&
        params.mode !== 'off' &&
        !mayTurnAppleOn(grants, params, ctx)
      ) {
        // Only the Mac's own prompt, in the front window, starts an Apple grant.
        throw new InvalidArgumentError('Connect Apple sources from Connectors on this Mac.')
      }
      const grant = ownerGrant(() =>
        grants.setOwnerMode(
          params.botId,
          params.connectorId,
          params.mode,
          params.allowedRepos !== undefined ? { allowedRepos: params.allowedRepos } : {}
        )
      )
      refreshBotGrantFields(params.botId)
      // Every page listing who uses an account reads it again.
      ctx.runtime.notifyBotsChanged({ botIds: [params.botId], kinds: ['settings'] })
      return { permission: toPermissionRecord(grant) }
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
      const result = await connectContextConnector(runtime, params)
      if (result.status === 'connected') {
        ctx.runtime.notifyBotsChanged({ kinds: ['settings'] })
      }
      return result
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
      const { connectorId, accountId, scope } = params
      await runtime.registry.disconnectAccount(connectorId, accountId, scope)
      await forgetConnectorAccount(connectorId, accountId)
      ctx.runtime.notifyBotsChanged({ kinds: ['settings'] })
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
      assertOwnerOrOwnPhone(ctx, 'list pending write approvals')
      const runtime = getContextAdapterRuntime()
      return {
        approvals: runtime.approvalQueue
          .listPendingApprovals({ botId: params.botId })
          .map((request) => approvalOwnerView(request, ctx.runtime.bots.list()))
      }
    }
  }),
  defineMethod({
    name: 'contextAdapters.approveWriteRequest',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersApproveWriteRequestParams,
    handler: async (params, ctx) => {
      const approvedVia = assertOwnerOrOwnPhone(ctx, 'approve write requests')
      const runtime = getContextAdapterRuntime()
      return await runtime.approvalQueue.approveWriteRequest({
        requestId: params.requestId,
        version: params.version,
        caller: { isOwner: true },
        approvedVia
      })
    }
  }),
  defineMethod({
    name: 'contextAdapters.rejectWriteRequest',
    permission: 'workspace',
    share: 'not-shared',
    params: ContextAdaptersRejectWriteRequestParams,
    handler: async (params, ctx) => {
      const approvedVia = assertOwnerOrOwnPhone(ctx, 'reject write requests')
      const runtime = getContextAdapterRuntime()
      return runtime.approvalQueue.rejectWriteRequest({
        requestId: params.requestId,
        version: params.version,
        caller: { isOwner: true },
        reason: params.reason,
        approvedVia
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
