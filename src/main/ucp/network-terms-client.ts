// Client for typed zero-amount negotiations, a resource's governance policy, the owner's pending
// approvals and the share-link resolver, under `/v1/cloud/network`. Every negotiation write
// carries a client operation ID and the version it read, so a replay is safe and a stale write
// is refused (409) rather than applied.
import {
  GovernancePolicyWire,
  PendingApprovalPageWire,
  ShareResolveWire,
  TypedNegotiationWire,
  type GovernancePolicy,
  type PendingApprovalPage,
  type ShareResolve,
  type TypedNegotiation
} from '../../shared/network/network-grant-wire'
import {
  NETWORK_ROUTES,
  createNetworkRequest,
  enc,
  query,
  readJsonBody,
  unwrapObject
} from './network-cloud-request'
import type { UcpCloudCallAuth } from './ucp-cloud-commerce-client'

export type NegotiationOpenBody = {
  client_operation_id: string
  expected_version: 0
  typed_terms: Record<string, unknown>
  message_text?: string
  quiet?: boolean
}

export type NegotiationOfferBody = {
  client_operation_id: string
  expected_version: number
  typed_terms: Record<string, unknown>
  message_text?: string
}

/** Accept, decline and withdraw all send this; approve adds a narrowing and the signature. */
export type NegotiationDecisionBody = {
  client_operation_id: string
  expected_version: number
  terms_sha256: string
  message_text?: string
}

export type NegotiationApproveBody = NegotiationDecisionBody & {
  override_terms?: Record<string, unknown>
  owner_mandate_signature?: string
  device_id?: string
  signed_at?: string
  nonce?: string
}

export type GovernancePolicyInput = {
  governance_mode: GovernancePolicy['governance_mode']
  auto_max_risk_tier: GovernancePolicy['auto_max_risk_tier']
  auto_max_daily_quota: number | null
  auto_allowed_audience: GovernancePolicy['auto_allowed_audience']
  auto_max_duration_seconds: number | null
}

export type NegotiationDecision = 'accept' | 'decline' | 'withdraw'

export function createNetworkTermsClient(fetchImpl: typeof globalThis.fetch = globalThis.fetch) {
  const request = createNetworkRequest(fetchImpl)
  const negotiations = (resourceId: string): string =>
    `${NETWORK_ROUTES}/resources/${enc(resourceId)}/negotiations`
  const parseNegotiation = async (response: Response): Promise<TypedNegotiation> =>
    TypedNegotiationWire.parse(unwrapObject(await readJsonBody(response), 'negotiation'))

  return {
    /** Opens a negotiation; `created` is false when the server replayed the same operation. */
    open: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      body: NegotiationOpenBody
    ): Promise<{ negotiation: TypedNegotiation; created: boolean }> => {
      const response = await request(auth, 'POST', negotiations(resourceId), { json: body })
      return { negotiation: await parseNegotiation(response), created: response.status === 201 }
    },

    get: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      negotiationId: string,
      signal?: AbortSignal
    ): Promise<TypedNegotiation> =>
      parseNegotiation(
        await request(auth, 'GET', `${negotiations(resourceId)}/${enc(negotiationId)}`, { signal })
      ),

    /** A counter-offer to the current terms, recorded by the server as `counter_offer`. */
    counterOffer: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      negotiationId: string,
      body: NegotiationOfferBody
    ): Promise<TypedNegotiation> =>
      parseNegotiation(
        await request(
          auth,
          'POST',
          `${negotiations(resourceId)}/${enc(negotiationId)}/counter-offers`,
          { json: body }
        )
      ),

    decide: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      negotiationId: string,
      decision: NegotiationDecision,
      body: NegotiationDecisionBody
    ): Promise<TypedNegotiation> =>
      parseNegotiation(
        await request(
          auth,
          'POST',
          `${negotiations(resourceId)}/${enc(negotiationId)}/${decision}`,
          { json: body }
        )
      ),

    /** The owner's approval; the server issues the grant in the same transaction. */
    approve: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      negotiationId: string,
      body: NegotiationApproveBody
    ): Promise<TypedNegotiation> =>
      parseNegotiation(
        await request(auth, 'POST', `${negotiations(resourceId)}/${enc(negotiationId)}/approve`, {
          json: body
        })
      ),

    getPolicy: async (auth: UcpCloudCallAuth, resourceId: string): Promise<GovernancePolicy> =>
      GovernancePolicyWire.parse(
        unwrapObject(
          await readJsonBody(
            await request(auth, 'GET', `${NETWORK_ROUTES}/resources/${enc(resourceId)}/governance`)
          ),
          'policy'
        )
      ),

    setPolicy: async (
      auth: UcpCloudCallAuth,
      resourceId: string,
      policy: GovernancePolicyInput
    ): Promise<GovernancePolicy> =>
      GovernancePolicyWire.parse(
        unwrapObject(
          await readJsonBody(
            await request(
              auth,
              'PUT',
              `${NETWORK_ROUTES}/resources/${enc(resourceId)}/governance`,
              { json: policy }
            )
          ),
          'policy'
        )
      ),

    listPending: async (
      auth: UcpCloudCallAuth,
      page: { limit?: number; offset?: number } = {}
    ): Promise<PendingApprovalPage> =>
      PendingApprovalPageWire.parse(
        await readJsonBody(
          await request(
            auth,
            'GET',
            `${NETWORK_ROUTES}/governance/pending${query({ limit: page.limit, offset: page.offset })}`
          )
        )
      ),

    /** A resource UUID, a visible slug or a share token, with an optional `?token=`. */
    shareResolve: async (
      auth: UcpCloudCallAuth,
      ref: string,
      token?: string
    ): Promise<ShareResolve> =>
      ShareResolveWire.parse(
        await readJsonBody(
          await request(
            auth,
            'GET',
            `${NETWORK_ROUTES}/share-resolve/${enc(ref)}${query({ token })}`
          )
        )
      )
  }
}

export type NetworkTermsClient = ReturnType<typeof createNetworkTermsClient>
