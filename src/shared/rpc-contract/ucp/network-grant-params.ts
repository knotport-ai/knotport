// Params of the typed-terms and grant methods: zero-amount negotiation, the owner's signed approval,
// governance policy, pending approvals, grants, one-click connect and invocation under a grant.
import * as z from 'zod'
import {
  AUTO_APPROVE_RISK_TIERS,
  DATA_RETENTION_VALUES,
  GOVERNANCE_AUDIENCES,
  GOVERNANCE_MODES,
  GRANT_ACCESS_MODES,
  GRANT_ROLES
} from '../../network/network-grant-wire'
import { NEGOTIATION_WAIT_MAX_MS } from '../../network/negotiation-wait'
import { TERMS_LIMITS, TIGHTEN_PRESETS } from '../../network/network-terms'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const Id = () => z.string().trim().min(1).max(128)
const Int = (min: number, max: number) => z.number().int().min(min).max(max)
const Message = () => z.string().trim().min(1).max(2000)
const Operation = () =>
  z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/)
const L = TERMS_LIMITS

function termsShape() {
  return {
    /** The pinned version; or name it by label or digest, or leave both out for the latest. */
    artifactVersionId: Id().optional(),
    versionRef: Id().optional(),
    accessMode: z.enum(GRANT_ACCESS_MODES),
    allowedOperations: z.array(Operation()).max(64).optional(),
    quotaRequestsPerDay: Int(L.dailyQuota.min, L.dailyQuota.max).optional(),
    quotaTotalRequests: Int(L.totalQuota.min, L.totalQuota.max).nullable().optional(),
    rateLimitRpm: Int(L.rateLimitRpm.min, L.rateLimitRpm.max).nullable().optional(),
    dataRetention: z.enum(DATA_RETENTION_VALUES).optional(),
    attributionRequired: z.boolean().optional(),
    allowedEgressDomains: z.array(z.string().trim().min(1).max(253)).max(16).optional(),
    durationSeconds: Int(L.durationSeconds.min, L.durationSeconds.max).optional(),
    /** Grants are free for now: only 0 is accepted. */
    priceMinor: z.literal(0).optional()
  }
}

export const NetworkTermsParams = lazyZodSchema(() => z.object(termsShape()).strict())
export type NetworkTermsInput = z.infer<typeof NetworkTermsParams>

const NegotiationRef = () => ({ resourceId: Id(), negotiationId: Id() })
const Version = () => z.number().int().min(0)
const Digest = () => z.string().regex(/^[0-9a-f]{64}$/)

export const NetworkNegotiationCreateParams = lazyZodSchema(() =>
  z.object({
    resourceId: Id(),
    terms: NetworkTermsParams,
    message: Message().optional(),
    quiet: z.boolean().optional()
  })
)

export const NetworkNegotiationRefParams = lazyZodSchema(() => z.object(NegotiationRef()))

export const NetworkNegotiationWaitParams = lazyZodSchema(() =>
  z.object({
    ...NegotiationRef(),
    /** The version the caller has; a newer one ends the wait at once. */
    afterVersion: Version().optional(),
    timeoutMs: z.number().int().min(1).max(NEGOTIATION_WAIT_MAX_MS).optional()
  })
)

export const NetworkNegotiationCounterParams = lazyZodSchema(() =>
  z.object({
    ...NegotiationRef(),
    terms: NetworkTermsParams,
    message: Message().optional(),
    expectedVersion: Version().optional()
  })
)

export const NetworkNegotiationDecisionParams = lazyZodSchema(() =>
  z.object({
    ...NegotiationRef(),
    message: Message().optional(),
    /** The version and digest the caller read; any newer offer is refused instead of answered. */
    expectedVersion: Version().optional(),
    termsSha256: Digest().optional()
  })
)

/** Approval signs terms, so it pins the exact version and digest the owner saw. */
export const NetworkNegotiationApproveParams = lazyZodSchema(() =>
  z.object({
    ...NegotiationRef(),
    expectedVersion: Version(),
    termsSha256: Digest(),
    /** Partial terms that only narrow the offer, such as a shorter duration or a lower quota. */
    overrideTerms: z.record(z.string(), z.unknown()).optional(),
    presets: z.array(z.enum(TIGHTEN_PRESETS)).max(3).optional(),
    message: Message().optional()
  })
)

/** One call for an agent: open, counter, accept, withdraw or read a typed negotiation. */
export const NetworkNegotiateParams = lazyZodSchema(() =>
  z
    .object({
      action: z.enum(['open', 'counter', 'accept', 'withdraw', 'status']),
      resourceId: Id(),
      negotiationId: Id().optional(),
      terms: NetworkTermsParams.optional(),
      message: Message().optional()
    })
    .refine((value) => value.action === 'open' || value.negotiationId !== undefined, {
      message: 'negotiationId is required for counter, accept, withdraw and status.'
    })
    .refine((value) => !['open', 'counter'].includes(value.action) || value.terms !== undefined, {
      message: 'terms are required to open or counter.'
    })
)
export type NetworkNegotiateInput = z.infer<typeof NetworkNegotiateParams>

export const NetworkResourceRefParams = lazyZodSchema(() => z.object({ resourceId: Id() }))

export const NetworkGovernanceSetParams = lazyZodSchema(() =>
  z.object({
    resourceId: Id(),
    mode: z.enum(GOVERNANCE_MODES),
    /** Automatic approval only ever covers the two lowest tiers. */
    maxRiskTier: z.enum(AUTO_APPROVE_RISK_TIERS).nullable().optional(),
    dailyQuota: Int(L.dailyQuota.min, L.dailyQuota.max).nullable().optional(),
    maxDurationSeconds: Int(L.durationSeconds.min, L.durationSeconds.max).nullable().optional(),
    audience: z.enum(GOVERNANCE_AUDIENCES).nullable().optional()
  })
)

export const NetworkPageParams = lazyZodSchema(() =>
  z.object({
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional()
  })
)

export const NetworkGrantsListParams = lazyZodSchema(() =>
  z.object({
    role: z.enum(GRANT_ROLES).optional(),
    resourceId: Id().optional(),
    status: z.enum(['active', 'paused', 'revoked', 'expired']).optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional()
  })
)

export const NetworkGrantRefParams = lazyZodSchema(() => z.object({ grantId: Id() }))

export const NetworkGrantConnectParams = lazyZodSchema(() =>
  z.object({
    grantId: Id(),
    /** The Bot or workspace folder the connected artifact serves. */
    botId: Id().optional(),
    workspacePath: z.string().trim().min(1).max(4096).optional()
  })
)

export const NetworkGrantInvokeParams = lazyZodSchema(() =>
  z.object({
    grantId: Id(),
    operationId: Operation(),
    input: z.record(z.string(), z.unknown()),
    idempotencyKey: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9._:-]{8,128}$/)
      .optional()
  })
)

export const NetworkGrantRevokeParams = lazyZodSchema(() =>
  z.object({
    grantId: Id(),
    reason: z.string().trim().min(1).max(500).optional(),
    /** `pause` stops it until the issuer resumes it; `revoke` (the default) is final. */
    mode: z.enum(['revoke', 'pause']).optional()
  })
)

export const NetworkShareResolveParams = lazyZodSchema(() =>
  z.object({ ref: Id(), token: z.string().trim().min(1).max(512).optional() })
)
