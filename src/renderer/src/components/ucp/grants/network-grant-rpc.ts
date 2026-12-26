// Renderer calls for typed terms, governance and grants. Everything runs in the local app, which
// holds the session, signs approvals with this device and keeps grant tokens in memory.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { botHostTarget } from '@/lib/bot-hosts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type {
  AUTO_APPROVE_RISK_TIERS,
  GovernanceAudience,
  GovernanceMode,
  GovernancePolicy,
  GrantRole,
  NetworkGrant,
  NetworkGrantPage,
  PendingApprovalPage,
  ShareResolve,
  TypedNegotiation
} from '../../../../../shared/network/network-grant-wire'
import type { TightenPreset } from '../../../../../shared/network/network-terms'
import type { NetworkTermsInput } from '../../../../../shared/rpc-contract/ucp/network-grant-params'

export type GovernancePolicyPatch = {
  mode: GovernanceMode
  maxRiskTier?: AutoApproveRiskTier | null
  dailyQuota?: number | null
  maxDurationSeconds?: number | null
  audience?: GovernanceAudience | null
}

type AutoApproveRiskTier = (typeof AUTO_APPROVE_RISK_TIERS)[number]

/** The version and terms digest a card showed; the decision applies to exactly that offer. */
export type NegotiationPins = { expectedVersion: number; termsSha256: string | null }

const pinParams = (pins: NegotiationPins) => ({
  expectedVersion: pins.expectedVersion,
  ...(pins.termsSha256 ? { termsSha256: pins.termsSha256 } : {})
})

export type GrantConnectView = {
  grant: NetworkGrant
  installation: { installPath: string; files: unknown[] } | null
  runtimeBinding: boolean
}

const local = () => botHostTarget(LOCAL_EXECUTION_HOST_ID)
const call = <T>(method: string, params: Record<string, unknown>): Promise<T> =>
  callRuntimeRpc<T>(local(), method, params)

export const networkGrantRpc = {
  listGrants: (params: { role?: GrantRole; resourceId?: string; status?: string } = {}) =>
    call<NetworkGrantPage>('network.grants.list', params),
  connect: (grantId: string) => call<GrantConnectView>('network.grants.connect', { grantId }),
  pause: (grantId: string) => call<NetworkGrant>('network.grants.pause', { grantId }),
  resume: (grantId: string) => call<NetworkGrant>('network.grants.resume', { grantId }),
  revoke: (grantId: string, reason?: string) =>
    call<NetworkGrant>('network.grants.revoke', { grantId, ...(reason ? { reason } : {}) }),

  getPolicy: (resourceId: string) =>
    call<GovernancePolicy>('network.governance.getPolicy', { resourceId }),
  setPolicy: (resourceId: string, patch: GovernancePolicyPatch) =>
    call<GovernancePolicy>('network.governance.setPolicy', { resourceId, ...patch }),
  listPending: () => call<PendingApprovalPage>('network.governance.listPending', { limit: 30 }),

  openNegotiation: (resourceId: string, terms: NetworkTermsInput) =>
    call<{ negotiation: TypedNegotiation; created: boolean }>('network.negotiations.create', {
      resourceId,
      terms
    }),
  approve: (
    resourceId: string,
    negotiationId: string,
    pins: NegotiationPins,
    presets: readonly TightenPreset[]
  ) =>
    call<TypedNegotiation>('network.negotiations.approve', {
      resourceId,
      negotiationId,
      ...pinParams(pins),
      ...(presets.length > 0 ? { presets } : {})
    }),
  decline: (resourceId: string, negotiationId: string, pins: NegotiationPins) =>
    call<TypedNegotiation>('network.negotiations.decline', {
      resourceId,
      negotiationId,
      ...pinParams(pins)
    }),
  shareResolve: (ref: string) => call<ShareResolve>('network.share.resolve', { ref })
}

export type NetworkGrantRpc = typeof networkGrantRpc
