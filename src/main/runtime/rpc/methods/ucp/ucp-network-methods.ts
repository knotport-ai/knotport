// Buyer inspect and negotiation, share links, the seller's checkout read and the local node ID.
// Writes go through the bot's `network` connector grant like publishing; a share link is sharing,
// so the team's sharing switch covers it too.
import {
  UcpCheckoutGetParams,
  UcpInspectResourceParams,
  UcpNegotiationCounterParams,
  UcpNegotiationDecisionParams,
  UcpNegotiationRefParams,
  UcpShareLinkCreateParams,
  UcpShareLinkRevokeParams,
  UcpStartNegotiationParams
} from '../../../../../shared/rpc-contract/ucp/ucp-network-params'
import { UcpResourceIdParams } from '../../../../../shared/rpc-contract/ucp/ucp-params'
import { currentUcpApprovalFollower } from '../../../../ucp/ucp-approval-runtime'
import { defineMethod, InvalidArgumentError } from '../../core'
import {
  enforceNetworkPublishPolicy,
  isNetworkSharingTeamBlocked,
  NETWORK_SHARING_TEAM_BLOCKED
} from './ucp-caller-gates'
import { ucpService } from './ucp-service-access'

const DAY_SECONDS = 24 * 60 * 60

const network = async () => (await ucpService()).network()

export const UCP_NETWORK_METHODS = [
  defineMethod({
    name: 'ucp.resources.inspect',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpInspectResourceParams,
    handler: async (params) => (await network()).inspect(params)
  }),
  defineMethod({
    name: 'ucp.negotiations.start',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpStartNegotiationParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.negotiations.start', params)
      return (await network()).startNegotiation(params)
    }
  }),
  defineMethod({
    name: 'ucp.negotiations.get',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpNegotiationRefParams,
    handler: async (params) => (await network()).getNegotiation(params)
  }),
  defineMethod({
    name: 'ucp.negotiations.counter',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpNegotiationCounterParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.negotiations.counter', params)
      return (await network()).counterNegotiation(params)
    }
  }),
  defineMethod({
    name: 'ucp.negotiations.accept',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpNegotiationDecisionParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.negotiations.accept', params)
      return (await network()).acceptNegotiation(params)
    }
  }),
  defineMethod({
    name: 'ucp.negotiations.withdraw',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpNegotiationDecisionParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.negotiations.withdraw', params)
      return (await network()).withdrawNegotiation(params)
    }
  }),
  defineMethod({
    name: 'ucp.resources.tokens.create',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpShareLinkCreateParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.resources.tokens.create', params)
      if (isNetworkSharingTeamBlocked()) {
        throw new InvalidArgumentError(NETWORK_SHARING_TEAM_BLOCKED)
      }
      return (await network()).createShareLink(params.resourceId, {
        ...(params.label ? { label: params.label } : {}),
        can_read: true,
        can_negotiate: params.canNegotiate ?? false,
        can_order: params.canOrder ?? false,
        ...(params.maxUses ? { max_uses: params.maxUses } : {}),
        ...(params.expiresInDays ? { expires_in_secs: params.expiresInDays * DAY_SECONDS } : {})
      })
    }
  }),
  defineMethod({
    name: 'ucp.resources.tokens.list',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpResourceIdParams,
    handler: async ({ resourceId }) => (await network()).listShareLinks(resourceId)
  }),
  defineMethod({
    name: 'ucp.resources.tokens.revoke',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpShareLinkRevokeParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'ucp.resources.tokens.revoke', params)
      await (await network()).revokeShareLink(params.resourceId, params.tokenId)
      return { revoked: true, tokenId: params.tokenId }
    }
  }),
  defineMethod({
    name: 'ucp.checkouts.get',
    permission: 'workspace',
    share: 'not-shared',
    params: UcpCheckoutGetParams,
    handler: async ({ checkoutId, resourceId }) => {
      const owner =
        resourceId ?? (await currentUcpApprovalFollower()?.resourceOf(checkoutId)) ?? null
      if (!owner) {
        throw new InvalidArgumentError(
          `This computer does not know which resource checkout "${checkoutId}" belongs to.`
        )
      }
      return { resourceId: owner, ...(await (await network()).getCheckout(owner, checkoutId)) }
    }
  }),
  defineMethod({
    name: 'ucp.localNode.get',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => ({ nodeId: (await ucpService()).localNodeId() })
  })
] as const
