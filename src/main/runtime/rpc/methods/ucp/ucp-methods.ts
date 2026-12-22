import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { resolveUcpService } from '../../../../ucp/ucp-service-slot'
import type { UcpService } from '../../../../ucp/ucp-service'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../bots/bot-of-caller'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from '../../../../context-adapters/live-connector-policy-gate'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import {
  UcpApproveCheckoutParams,
  UcpDeclineCheckoutParams,
  UcpDiscoverResourcesParams,
  UcpPublishResourceParams,
  UcpResolveUriParams,
  UcpResourceAnalyticsParams,
  UcpResourceIdParams,
  UcpStoreListProductsParams,
  UcpUpdateResourceParams
} from '../../../../../shared/rpc-contract/ucp/ucp-params'

async function ucpService(): Promise<UcpService> {
  const installed = await resolveUcpService()
  if (!installed) {
    throw new Error('Knotport Network service is not available on this host.')
  }
  return installed
}

function enforceNetworkPublishPolicy(
  context: RpcContext,
  actionKind: string,
  params: Record<string, unknown>
): void {
  if (context.agentBrokerChannel === true && !context.agentPrincipal) {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }
  const resolvedSessionId =
    context.agentPrincipal?.sessionId ?? sessionCallerOf(context.orchestrationCaller)?.sessionId
  const bot =
    context.agentPrincipal !== undefined
      ? { id: context.agentPrincipal.botId }
      : resolvedSessionId && context.runtime.bots && context.runtime.lookAround
        ? botOfCaller(context.runtime, resolvedSessionId, context.pairedDeviceId)
        : null
  if (!bot) {
    return
  }
  try {
    enforceLiveConnectorPermission({
      botId: bot.id,
      connector: 'network',
      operation: 'write',
      actionKind,
      actsFor: context.agentPrincipal?.actsFor ?? 'owner',
      tainted: context.agentPrincipal?.tainted === true,
      ...(resolvedSessionId ? { originSessionId: resolvedSessionId } : {}),
      payload: params,
      replay: { method: actionKind, params }
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      throw new InvalidArgumentError(error.message)
    }
    throw error
  }
}

export const UCP_METHODS = [
  defineMethod({
    name: 'ucp.resources.publish',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpPublishResourceParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.resources.publish', params)
      return (await ucpService()).publishResource(params)
    }
  }),
  defineMethod({
    name: 'ucp.resources.list',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await ucpService()).listResources()
  }),
  defineMethod({
    name: 'ucp.resources.get',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResourceIdParams,
    handler: async ({ resourceId }) => (await ucpService()).getResource(resourceId)
  }),
  defineMethod({
    name: 'ucp.resources.update',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpUpdateResourceParams,
    handler: async ({ resourceId, patch }, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.resources.update', { resourceId, patch })
      return (await ucpService()).updateResource(resourceId, patch)
    }
  }),
  defineMethod({
    name: 'ucp.resources.archive',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResourceIdParams,
    handler: async ({ resourceId }, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.resources.archive', { resourceId })
      return (await ucpService()).archiveResource(resourceId)
    }
  }),
  defineMethod({
    name: 'ucp.resources.discover',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpDiscoverResourcesParams,
    handler: async (params) => (await ucpService()).discoverResources(params)
  }),
  defineMethod({
    name: 'ucp.resources.resolve',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResolveUriParams,
    handler: async ({ uri, token }) => (await ucpService()).resolveUri(uri, token)
  }),
  defineMethod({
    name: 'ucp.resources.verifyDomain',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResourceIdParams,
    handler: async ({ resourceId }) => (await ucpService()).verifyCustomDomain(resourceId)
  }),
  defineMethod({
    name: 'ucp.resources.analytics',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResourceAnalyticsParams,
    handler: async ({ resourceId, days }) =>
      (await ucpService()).getResourceAnalytics(resourceId, days)
  }),
  defineMethod({
    name: 'ucp.checkouts.approve',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpApproveCheckoutParams,
    handler: async (params) => (await ucpService()).approveCheckout(params)
  }),
  defineMethod({
    name: 'ucp.checkouts.decline',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpDeclineCheckoutParams,
    handler: async (params) => (await ucpService()).declineCheckout(params)
  }),
  defineMethod({
    name: 'ucp.store.listProducts',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpStoreListProductsParams,
    handler: async ({ resourceId, ...query }) =>
      (await ucpService()).listStoreProducts(resourceId, query)
  }),
  defineMethod({
    name: 'ucp.store.exportCatalogSnapshot',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResourceIdParams,
    handler: async ({ resourceId }) => (await ucpService()).exportCatalogSnapshot(resourceId)
  })
] as const
