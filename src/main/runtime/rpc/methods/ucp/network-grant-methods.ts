// Grants on Knotport Network: list and read them, one-click connect, invoke under a grant, pause,
// resume and revoke, and resolve a share link. Connecting, invoking, pausing and revoking are
// writes under the bot's `network` connector grant; resuming hands access back, so only the owner
// may do it. A grant bearer never leaves the main process.
import {
  NetworkGrantConnectParams,
  NetworkGrantInvokeParams,
  NetworkGrantRefParams,
  NetworkGrantRevokeParams,
  NetworkGrantsListParams,
  NetworkShareResolveParams
} from '../../../../../shared/rpc-contract/ucp/network-grant-params'
import { defineMethod } from '../../core'
import {
  NETWORK_GRANT_DECISION_OWNER_ONLY,
  assertOwnerHandCaller,
  enforceNetworkPublishPolicy
} from './ucp-caller-gates'
import { withTermsErrors } from './network-terms-errors'
import { ucpService } from './ucp-service-access'

const grants = async () => (await ucpService()).network().grants

export const NETWORK_GRANT_METHODS = [
  defineMethod({
    name: 'network.grants.list',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantsListParams,
    handler: async (params) => withTermsErrors(async () => (await grants()).list(params))
  }),
  defineMethod({
    name: 'network.grants.get',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantRefParams,
    handler: async ({ grantId }) => withTermsErrors(async () => (await grants()).get(grantId))
  }),
  defineMethod({
    name: 'network.grants.connect',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantConnectParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.grants.connect', params)
      const target = params.botId
        ? ({ kind: 'bot', botId: params.botId } as const)
        : params.workspacePath
          ? ({ kind: 'workspace', path: params.workspacePath } as const)
          : undefined
      return withTermsErrors(async () => (await grants()).connect(params.grantId, target))
    }
  }),
  defineMethod({
    name: 'network.grants.invoke',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantInvokeParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.grants.invoke', params)
      return withTermsErrors(async () => (await grants()).invoke(params))
    }
  }),
  defineMethod({
    name: 'network.grants.pause',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantRefParams,
    handler: async ({ grantId }, context) => {
      enforceNetworkPublishPolicy(context, 'network.grants.pause', { grantId })
      return withTermsErrors(async () => (await grants()).pause(grantId))
    }
  }),
  defineMethod({
    name: 'network.grants.resume',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantRefParams,
    handler: async ({ grantId }, context) => {
      assertOwnerHandCaller(context, NETWORK_GRANT_DECISION_OWNER_ONLY)
      return withTermsErrors(async () => (await grants()).resume(grantId))
    }
  }),
  defineMethod({
    name: 'network.grants.revoke',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGrantRevokeParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.grants.revoke', params)
      return withTermsErrors(async () =>
        params.mode === 'pause'
          ? (await grants()).pause(params.grantId)
          : (await grants()).revoke(params.grantId, params.reason)
      )
    }
  }),
  defineMethod({
    name: 'network.share.resolve',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkShareResolveParams,
    handler: async ({ ref, token }) =>
      withTermsErrors(async () => (await ucpService()).network().terms.shareResolve(ref, token))
  })
]
