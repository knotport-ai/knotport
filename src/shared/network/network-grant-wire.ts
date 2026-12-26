// Responses of the Knotport Network terms routes under `/v1/cloud/network`: typed zero-amount
// negotiations, the resource's governance policy, the owner's pending approvals, grants, grant
// tokens, invocation receipts and the share-link resolver. `typed_terms` is kept exactly as the
// server sent it, because `terms_sha256` is the SHA-256 of its RFC 8785 canonical text.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ArtifactRiskFactsWire, ArtifactRiskTierWire } from './artifact-envelope'

export const GRANT_ACCESS_MODES = ['pull', 'invoke', 'both'] as const
export type GrantAccessMode = (typeof GRANT_ACCESS_MODES)[number]

export const DATA_RETENTION_VALUES = ['none', 'session_only', 'unspecified'] as const
export type DataRetention = (typeof DATA_RETENTION_VALUES)[number]

export const GOVERNANCE_MODES = [
  'ask_every_time',
  'auto_within_policy',
  'autonomous_within_cap'
] as const
export type GovernanceMode = (typeof GOVERNANCE_MODES)[number]

/** The only risk tiers a governance policy may approve without the owner. */
export const AUTO_APPROVE_RISK_TIERS = ['R0', 'R1'] as const

export const GOVERNANCE_AUDIENCES = ['contacts', 'public'] as const
export type GovernanceAudience = (typeof GOVERNANCE_AUDIENCES)[number]

export const GRANT_ROLES = ['granted_by_me', 'granted_to_me', 'all'] as const
export type GrantRole = (typeof GRANT_ROLES)[number]

/** Terminal negotiation states; every other state can still move. */
export const SETTLED_NEGOTIATION_STATES = [
  'grant_issued',
  'declined',
  'withdrawn',
  'expired',
  'revoked'
] as const

const JsonObject = () => z.record(z.string(), z.unknown())
const Text = () => z.string()
const Nullable = <T extends z.ZodType>(schema: T) => schema.nullable().optional().default(null)
const Count = () => Nullable(z.number().int())

export const CounterpartyWire = lazyZodSchema(() =>
  z.object({ account_id: z.string(), display_name: Nullable(z.string()) })
)
export type Counterparty = z.infer<typeof CounterpartyWire>

export const NegotiationRevisionWire = lazyZodSchema(() =>
  z
    .object({
      // Every column below is nullable on the server: older events carry no typed terms, and an
      // actor whose account was deleted reads back as null.
      version: Count(),
      terms_sha256: Nullable(z.string()),
      actor_account_id: Nullable(z.string()),
      typed_terms: Nullable(JsonObject()),
      message_text: Nullable(z.string()),
      created_at: z.string().optional()
    })
    .passthrough()
)
export type NegotiationRevision = z.infer<typeof NegotiationRevisionWire>

export const TypedNegotiationWire = lazyZodSchema(() =>
  z.object({
    negotiation_id: z.string().min(1),
    resource_id: z.string().min(1),
    version: z.number().int(),
    state: Text(),
    terms_sha256: z.string(),
    typed_terms: JsonObject(),
    grant_id: Nullable(z.string()),
    expires_at: Nullable(z.string()),
    risk_tier: ArtifactRiskTierWire.nullable().optional().catch(null),
    requires_biometric: z.boolean().optional().default(false),
    requester_account_id: z.string(),
    offer_actor_account_id: Nullable(z.string()),
    quiet: z.boolean().optional().default(false),
    revisions: z.array(NegotiationRevisionWire).optional().default([])
  })
)
export type TypedNegotiation = z.infer<typeof TypedNegotiationWire>

export const GovernancePolicyWire = lazyZodSchema(() =>
  z.object({
    governance_mode: z.enum(GOVERNANCE_MODES).catch('ask_every_time'),
    auto_max_risk_tier: ArtifactRiskTierWire.nullable().optional().catch(null).default(null),
    auto_max_daily_quota: Count(),
    auto_allowed_audience: z.enum(GOVERNANCE_AUDIENCES).nullable().optional().catch(null),
    auto_max_duration_seconds: Count()
  })
)
export type GovernancePolicy = z.infer<typeof GovernancePolicyWire>

export const PendingApprovalWire = lazyZodSchema(() =>
  z.object({
    kind: z.enum(['ucp_negotiation', 'discussion_signoff']),
    id: z.string().min(1),
    version: z.number().int(),
    terms_sha256: Nullable(z.string()),
    risk_tier: ArtifactRiskTierWire.nullable().optional().catch(null),
    typed_terms: Nullable(JsonObject()),
    artifact_summary: Nullable(JsonObject()),
    counterparty: CounterpartyWire.nullable().optional().catch(null),
    expires_at: Nullable(z.string()),
    requires_biometric: z.boolean().optional().default(false),
    topic: Nullable(z.string()),
    discussion: Nullable(
      z.object({
        conversation_id: z.string(),
        final_draft_version: z.number().int().optional(),
        final_draft: Nullable(z.string()),
        has_key_actions: z.boolean().optional().default(false)
      })
    )
  })
)
export type PendingApproval = z.infer<typeof PendingApprovalWire>

export const PendingApprovalPageWire = lazyZodSchema(() =>
  z.object({
    items: z.array(PendingApprovalWire),
    limit: z.number().int().optional(),
    offset: z.number().int().optional()
  })
)
export type PendingApprovalPage = z.infer<typeof PendingApprovalPageWire>

export const GrantArtifactVersionWire = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    version_label: Nullable(z.string()),
    manifest_digest: z.string(),
    artifact_kinds: z.array(z.string()).optional().default([]),
    risk_tier: ArtifactRiskTierWire.nullable().optional().catch(null),
    publication_state: Nullable(z.string()),
    title: Nullable(z.string()),
    slug: Nullable(z.string())
  })
)
export type GrantArtifactVersion = z.infer<typeof GrantArtifactVersionWire>

export const NetworkGrantWire = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    resource_id: z.string().min(1),
    artifact_version_id: z.string(),
    manifest_digest: z.string(),
    negotiation_id: Nullable(z.string()),
    agreement_terms_sha256: Nullable(z.string()),
    grantor_account_id: z.string(),
    grantee_account_id: z.string(),
    access_mode: z.enum(GRANT_ACCESS_MODES),
    allowed_operations: z.array(z.string()).optional().default([]),
    typed_terms: JsonObject().optional().default({}),
    quota_requests_per_day: Count(),
    quota_total_requests: Count(),
    rate_limit_rpm: Count(),
    used_total_requests: z.number().int().optional().default(0),
    used_daily_requests: z.number().int().optional().default(0),
    remaining_total_quota: Count(),
    remaining_daily_quota: Count(),
    status: Text(),
    policy_epoch: z.union([z.number(), z.string()]).nullable().optional().default(null),
    expires_at: Nullable(z.string()),
    paused_at: Nullable(z.string()),
    revoked_at: Nullable(z.string()),
    revoked_by: Nullable(z.string()),
    revoke_reason: Nullable(z.string()),
    created_at: Nullable(z.string()),
    updated_at: Nullable(z.string()),
    artifact_version: GrantArtifactVersionWire.nullable().optional().catch(null),
    counterparty: CounterpartyWire.nullable().optional().catch(null)
  })
)
export type NetworkGrant = z.infer<typeof NetworkGrantWire>

export const NetworkGrantPageWire = lazyZodSchema(() =>
  z.object({
    grants: z.array(NetworkGrantWire),
    limit: z.number().int().optional(),
    offset: z.number().int().optional()
  })
)
export type NetworkGrantPage = z.infer<typeof NetworkGrantPageWire>

/** A short-lived grant bearer. It lives in memory only and is never written anywhere. */
export const GrantTokenWire = lazyZodSchema(() =>
  z.object({
    access_token: z.string().min(16),
    token_type: z.literal('Bearer'),
    expires_at: z.string(),
    expires_in: z.number().int(),
    grant_id: z.string()
  })
)
export type GrantToken = z.infer<typeof GrantTokenWire>

export const InvocationBindingWire = lazyZodSchema(() =>
  z.object({
    audience: z.string(),
    transport: z.string(),
    /** Null when the grant allows no egress, so there is no lease to hand over. */
    lease: Nullable(z.string()),
    expires_at: Nullable(z.string())
  })
)
export type InvocationBinding = z.infer<typeof InvocationBindingWire>

export const GrantInvocationReceiptWire = lazyZodSchema(() =>
  z.object({
    invocation_id: z.string(),
    grant_id: z.string(),
    resource_id: z.string(),
    manifest_digest: z.string(),
    operation_id: z.string(),
    status: z.string(),
    remaining_daily_quota: Count(),
    remaining_total_quota: Count(),
    binding: InvocationBindingWire.nullable().optional().default(null)
  })
)
export type GrantInvocationReceipt = z.infer<typeof GrantInvocationReceiptWire>

export const ShareResolveWire = lazyZodSchema(() =>
  z.object({
    resource_id: z.string(),
    slug: Nullable(z.string()),
    title: Nullable(z.string()),
    summary: Nullable(z.string()),
    /** The published version a request pins by default; null before the first publication. */
    latest_artifact_version_id: Nullable(z.string()),
    latest_version_label: Nullable(z.string()),
    manifest_digest: Nullable(z.string()),
    artifact_kinds: z.array(z.string()).optional().default([]),
    risk_tier: ArtifactRiskTierWire.nullable().optional().catch(null),
    risk_facts: ArtifactRiskFactsWire.nullable().optional().catch(null),
    capabilities: z.array(z.unknown()).optional().default([]),
    bindings: z.array(z.unknown()).optional().default([]),
    governance_mode: z.enum(GOVERNANCE_MODES).nullable().optional().catch(null),
    caller_can_auto_connect: z.boolean().optional().default(false),
    active_grant_id: Nullable(z.string()),
    lens: Nullable(JsonObject())
  })
)
export type ShareResolve = z.infer<typeof ShareResolveWire>
