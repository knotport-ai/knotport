import { scanLocalPublishPreflight } from '../../../../network/preflight-local-publish'
import { ArtifactPreflightBlockedError } from '../../../../ucp/network-artifact-service'
import { defineMethod, InvalidArgumentError } from '../../core'
import { currentUcpApprovalFollower } from '../../../../ucp/ucp-approval-runtime'
import {
  networkStagingDir,
  stageInlineNetworkContent
} from '../../../../ucp/network-inline-staging'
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
import {
  assertOwnerCheckoutDecisionCaller,
  enforceNetworkPublishPolicy,
  enforceNetworkSharingPolicy,
  isNetworkSharingTeamBlocked
} from './ucp-caller-gates'
import { UCP_NETWORK_METHODS } from './ucp-network-methods'
import { ucpService } from './ucp-service-access'

/** Settles the owner's Needs you Item for a decided checkout; the decision itself already stands. */
async function settleApprovalItem(args: {
  checkoutId: string
  outcome: 'approved' | 'declined'
  orderId?: string | null
  reason?: string
}): Promise<void> {
  await currentUcpApprovalFollower()
    ?.settle(args)
    .catch(() => undefined)
}

export const UCP_METHODS = [
  defineMethod({
    name: 'ucp.resources.publish',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpPublishResourceParams,
    handler: async ({ inlineContent, ...params }, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.resources.publish', params)
      enforceNetworkSharingPolicy(context, params.visibility_tier)
      const preflight = await scanLocalPublishPreflight({ ...params, inlineContent })
      if (!preflight.ok) {
        throw new InvalidArgumentError(new ArtifactPreflightBlockedError(preflight).message)
      }
      const localPathOrDsn = inlineContent
        ? await stageInlineNetworkContent(networkStagingDir(), params.resource_slug, inlineContent)
        : params.localPathOrDsn
      return (await ucpService()).publishResource({
        ...params,
        ...(localPathOrDsn ? { localPathOrDsn } : {})
      })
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
      const service = await ucpService()
      // While the team blocks sharing, a patch that leaves visibility alone is judged by the current one.
      const visibility =
        patch.visibility_tier ??
        (isNetworkSharingTeamBlocked()
          ? (await service.getResource(resourceId)).visibility_tier
          : undefined)
      enforceNetworkSharingPolicy(context, visibility)
      return service.updateResource(resourceId, patch)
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
    handler: async (params, context) => {
      assertOwnerCheckoutDecisionCaller(context)
      const decided = await (await ucpService()).approveCheckout(params)
      await settleApprovalItem({
        checkoutId: params.checkoutId,
        outcome: 'approved',
        orderId: decided.order?.order_id ?? decided.checkout.order_id
      })
      return decided
    }
  }),
  defineMethod({
    name: 'ucp.checkouts.decline',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpDeclineCheckoutParams,
    handler: async (params, context) => {
      assertOwnerCheckoutDecisionCaller(context)
      const decided = await (await ucpService()).declineCheckout(params)
      await settleApprovalItem({
        checkoutId: params.checkoutId,
        outcome: 'declined',
        ...(params.reason ? { reason: params.reason } : {})
      })
      return decided
    }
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
  }),
  ...UCP_NETWORK_METHODS
] as const
