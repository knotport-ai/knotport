import {
  SecurityEgressAllowDomainParams,
  SecurityEgressDenyDomainParams,
  SecurityEgressStatusParams
} from '../../../../shared/rpc-contract/security-egress-params'
import { getEgressProxyDaemon } from '../../../security/egress-proxy-daemon'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { ownerOnly } from './bots-caller-gates'

function assertOwnerEgressApprovalCaller(ctx: RpcContext, actionLabel: string): void {
  const refusal = `Only the host owner may ${actionLabel}`
  ownerOnly(ctx, refusal)
  if (
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.callerScope !== undefined ||
    ctx.plugin !== undefined
  ) {
    throw new InvalidArgumentError(refusal)
  }
}

export const SECURITY_EGRESS_METHODS = [
  defineMethod({
    name: 'security.egress.status',
    permission: 'workspace',
    share: 'not-shared',
    params: SecurityEgressStatusParams,
    handler: async (_params, ctx) => {
      assertOwnerEgressApprovalCaller(ctx, 'read egress proxy status')
      return await getEgressProxyDaemon().getStatus()
    }
  }),
  defineMethod({
    name: 'security.egress.allowDomain',
    permission: 'workspace',
    share: 'not-shared',
    params: SecurityEgressAllowDomainParams,
    handler: async (params, ctx) => {
      assertOwnerEgressApprovalCaller(ctx, 'allow egress domains')
      return await getEgressProxyDaemon().allowDomain(params.domain, params.scope, params.botId)
    }
  }),
  defineMethod({
    name: 'security.egress.denyDomain',
    permission: 'workspace',
    share: 'not-shared',
    params: SecurityEgressDenyDomainParams,
    handler: async (params, ctx) => {
      assertOwnerEgressApprovalCaller(ctx, 'dismiss blocked egress domain prompts')
      return await getEgressProxyDaemon().denyDomain({
        eventId: params.eventId,
        domain: params.domain
      })
    }
  })
] as const
