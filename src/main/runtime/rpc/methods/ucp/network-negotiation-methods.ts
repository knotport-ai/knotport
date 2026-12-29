// Typed zero-amount negotiation and governance on Knotport Network. A requester's open, counter,
// accept and withdraw are writes under the bot's `network` connector grant. Approving terms (which
// issues a grant, signed by this confirmed device), declining and changing the governance policy
// are the owner's own decisions, so no agent can make them.
import {
  NetworkGovernanceSetParams,
  NetworkNegotiateParams,
  NetworkNegotiationApproveParams,
  NetworkNegotiationCounterParams,
  NetworkNegotiationCreateParams,
  NetworkNegotiationDecisionParams,
  NetworkNegotiationRefParams,
  NetworkNegotiationWaitParams,
  NetworkPageParams,
  NetworkResourceRefParams,
  type NetworkNegotiateInput,
  type NetworkTermsInput
} from '../../../../../shared/rpc-contract/ucp/network-grant-params'
import { NEGOTIATION_WAIT_DEFAULT_MS } from '../../../../../shared/network/negotiation-wait'
import { runtimeCloudEvents } from '../../../../mcp-events/mcp-events-runtime'
import type { OpenTermsInput } from '../../../../ucp/network-negotiation-service'
import { waitForNegotiation } from '../../../../ucp/network-negotiation-wait'
import { UcpNotSignedInError } from '../../../../ucp/ucp-service'
import { defineMethod } from '../../core'
import {
  NETWORK_GRANT_DECISION_OWNER_ONLY,
  assertOwnerCheckoutDecisionCaller,
  assertOwnerHandCaller,
  enforceNetworkPublishPolicy
} from './ucp-caller-gates'
import { withTermsErrors } from './network-terms-errors'
import { ucpService } from './ucp-service-access'

const terms = async () => (await ucpService()).network().terms

function toTerms(input: NetworkTermsInput): OpenTermsInput {
  const { priceMinor: _zero, ...rest } = input
  return rest
}

async function negotiate(params: NetworkNegotiateInput) {
  const service = await terms()
  const ref = { resourceId: params.resourceId, negotiationId: params.negotiationId ?? '' }
  const message = params.message ? { message: params.message } : {}
  switch (params.action) {
    case 'open':
      return (
        await service.open({
          resourceId: params.resourceId,
          terms: toTerms(params.terms ?? { accessMode: 'pull' }),
          ...message
        })
      ).negotiation
    case 'counter':
      return service.counter({
        ...ref,
        terms: toTerms(params.terms ?? { accessMode: 'pull' }),
        ...message
      })
    case 'accept':
      return service.accept({ ...ref, ...message })
    case 'withdraw':
      return service.withdraw({ ...ref, ...message })
    case 'status':
      return service.get(ref)
  }
}

export const NETWORK_NEGOTIATION_METHODS = [
  defineMethod({
    name: 'network.negotiations.create',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationCreateParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.negotiations.create', params)
      return withTermsErrors(async () =>
        (await terms()).open({
          resourceId: params.resourceId,
          terms: toTerms(params.terms),
          ...(params.message ? { message: params.message } : {}),
          ...(params.quiet ? { quiet: true } : {})
        })
      )
    }
  }),
  defineMethod({
    name: 'network.negotiations.negotiate',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiateParams,
    handler: async (params, context) => {
      if (params.action !== 'status') {
        enforceNetworkPublishPolicy(context, 'network.negotiations.negotiate', params)
      }
      return withTermsErrors(() => negotiate(params))
    }
  }),
  defineMethod({
    name: 'network.negotiations.get',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationRefParams,
    handler: async (params) => withTermsErrors(async () => (await terms()).get(params))
  }),
  defineMethod({
    name: 'network.negotiations.wait',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationWaitParams,
    handler: async ({ afterVersion, timeoutMs, ...ref }, { runtime, signal }) => {
      const changes = runtimeCloudEvents(runtime)
      const signedIn = changes?.signedIn
      if (!changes || !signedIn) {
        throw new UcpNotSignedInError()
      }
      return withTermsErrors(() =>
        waitForNegotiation({
          read: async (ended) => {
            const service = await terms()
            ended.throwIfAborted()
            return service.get(ref, ended)
          },
          signedIn,
          changes,
          timeoutMs: timeoutMs ?? NEGOTIATION_WAIT_DEFAULT_MS,
          ...(afterVersion === undefined ? {} : { afterVersion }),
          ...(signal ? { signal } : {})
        })
      )
    }
  }),
  defineMethod({
    name: 'network.negotiations.counter',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationCounterParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.negotiations.counter', params)
      return withTermsErrors(async () =>
        (await terms()).counter({ ...params, terms: toTerms(params.terms) })
      )
    }
  }),
  defineMethod({
    name: 'network.negotiations.accept',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationDecisionParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.negotiations.accept', params)
      return withTermsErrors(async () => (await terms()).accept(params))
    }
  }),
  defineMethod({
    name: 'network.negotiations.withdraw',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationDecisionParams,
    handler: async (params, context) => {
      enforceNetworkPublishPolicy(context, 'network.negotiations.withdraw', params)
      return withTermsErrors(async () => (await terms()).withdraw(params))
    }
  }),
  defineMethod({
    name: 'network.negotiations.approve',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationApproveParams,
    handler: async (params, context) => {
      assertOwnerCheckoutDecisionCaller(context, NETWORK_GRANT_DECISION_OWNER_ONLY)
      return withTermsErrors(async () =>
        (await terms()).approve({
          resourceId: params.resourceId,
          negotiationId: params.negotiationId,
          // The exact offer the owner saw; a newer one is refused instead of signed.
          expectedVersion: params.expectedVersion,
          termsSha256: params.termsSha256,
          ...(params.overrideTerms ? { override: params.overrideTerms } : {}),
          ...(params.presets ? { presets: params.presets } : {}),
          ...(params.message ? { message: params.message } : {})
        })
      )
    }
  }),
  defineMethod({
    name: 'network.negotiations.decline',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkNegotiationDecisionParams,
    handler: async (params, context) => {
      assertOwnerCheckoutDecisionCaller(context, NETWORK_GRANT_DECISION_OWNER_ONLY)
      return withTermsErrors(async () => (await terms()).decline(params))
    }
  }),
  defineMethod({
    name: 'network.governance.getPolicy',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkResourceRefParams,
    handler: async ({ resourceId }) =>
      withTermsErrors(async () => (await terms()).getPolicy(resourceId))
  }),
  defineMethod({
    name: 'network.governance.setPolicy',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkGovernanceSetParams,
    handler: async (params, context) => {
      assertOwnerHandCaller(context, NETWORK_GRANT_DECISION_OWNER_ONLY)
      return withTermsErrors(async () =>
        (await terms()).setPolicy(params.resourceId, {
          governance_mode: params.mode,
          auto_max_risk_tier: params.maxRiskTier ?? null,
          auto_max_daily_quota: params.dailyQuota ?? null,
          auto_allowed_audience: params.audience ?? null,
          auto_max_duration_seconds: params.maxDurationSeconds ?? null
        })
      )
    }
  }),
  defineMethod({
    name: 'network.governance.listPending',
    permission: 'workspace',
    share: 'not-shared',
    params: NetworkPageParams,
    handler: async (params) => withTermsErrors(async () => (await terms()).listPending(params))
  })
]
