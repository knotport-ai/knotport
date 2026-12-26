// Typed zero-amount terms (`com.knotport.terms/1`): what a requester proposes, the digest both
// sides agree on, the owner's tightening presets, and the `kp-ucp-mandate/v1` message a confirmed
// device signs to approve. Every digest is the SHA-256 of the RFC 8785 canonical text, the same
// bytes the server hashes, so a desktop digest equals the server's byte for byte.
import { canonicalJson, sha256Hex } from './artifact-canonical-json'
import {
  DATA_RETENTION_VALUES,
  GRANT_ACCESS_MODES,
  type DataRetention,
  type GrantAccessMode
} from './network-grant-wire'

export const TYPED_TERMS_SCHEMA = 'com.knotport.terms/1' as const
export const UCP_MANDATE_DOMAIN = 'kp-ucp-mandate/v1' as const

/** Server bounds, so a form never offers a value the server refuses. */
export const TERMS_LIMITS = {
  dailyQuota: { min: 1, max: 10_000, default: 100 },
  totalQuota: { min: 1, max: 1_000_000 },
  rateLimitRpm: { min: 1, max: 600 },
  durationSeconds: { min: 1, max: 2_592_000, default: 86_400 }
} as const

/** What a requester or a Bot fills in; the price is always zero while settlement is off. */
export type TermsProposal = {
  artifactVersionId: string
  accessMode: GrantAccessMode
  versionLabel?: string
  manifestDigest?: string
  allowedOperations?: readonly string[]
  quotaRequestsPerDay?: number
  quotaTotalRequests?: number | null
  rateLimitRpm?: number | null
  dataRetention?: DataRetention
  attributionRequired?: boolean
  allowedEgressDomains?: readonly string[]
  durationSeconds?: number
}

export class TermsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TermsError'
  }
}

function within(value: number | null | undefined, min: number, max: number, name: string): void {
  if (value === undefined || value === null) {
    return
  }
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new TermsError(`${name} must be a whole number from ${min} to ${max}.`)
  }
}

const utf8 = new TextEncoder()

/** Ascending UTF-8 byte order, the order of the server's sorted sets (not UTF-16 code units). */
export function byteOrder(left: string, right: string): number {
  const a = utf8.encode(left)
  const b = utf8.encode(right)
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) {
      return a[index] - b[index]
    }
  }
  return a.length - b.length
}

/** A proposal's operations: trimmed, without blanks or repeats, sorted as the server sorts them. */
export function normalizeOperations(operations: readonly string[]): string[] {
  return [...new Set(operations.map((operation) => operation.trim()).filter(Boolean))].sort(
    byteOrder
  )
}

/** The `typed_terms` body for a proposal; `price_minor` is the integer 0 and nothing else. */
export function buildTypedTerms(proposal: TermsProposal): Record<string, unknown> {
  if (!GRANT_ACCESS_MODES.includes(proposal.accessMode)) {
    throw new TermsError('access_mode must be pull, invoke or both.')
  }
  if (proposal.dataRetention && !DATA_RETENTION_VALUES.includes(proposal.dataRetention)) {
    throw new TermsError('data_retention must be none, session_only or unspecified.')
  }
  const limits = TERMS_LIMITS
  within(proposal.quotaRequestsPerDay, limits.dailyQuota.min, limits.dailyQuota.max, 'Daily quota')
  within(proposal.quotaTotalRequests, limits.totalQuota.min, limits.totalQuota.max, 'Total quota')
  within(proposal.rateLimitRpm, limits.rateLimitRpm.min, limits.rateLimitRpm.max, 'Rate limit')
  within(
    proposal.durationSeconds,
    limits.durationSeconds.min,
    limits.durationSeconds.max,
    'Duration'
  )
  return {
    schema: TYPED_TERMS_SCHEMA,
    artifact_version_id: proposal.artifactVersionId,
    ...(proposal.versionLabel ? { version_label: proposal.versionLabel } : {}),
    ...(proposal.manifestDigest ? { manifest_digest: proposal.manifestDigest } : {}),
    access_mode: proposal.accessMode,
    price_minor: 0,
    currency: 'USD',
    ...(proposal.allowedOperations
      ? { allowed_operations: normalizeOperations(proposal.allowedOperations) }
      : {}),
    ...(proposal.quotaRequestsPerDay !== undefined
      ? { quota_requests_per_day: proposal.quotaRequestsPerDay }
      : {}),
    ...(proposal.quotaTotalRequests !== undefined
      ? { quota_total_requests: proposal.quotaTotalRequests }
      : {}),
    ...(proposal.rateLimitRpm !== undefined ? { rate_limit_rpm: proposal.rateLimitRpm } : {}),
    ...(proposal.dataRetention ? { data_retention: proposal.dataRetention } : {}),
    ...(proposal.attributionRequired !== undefined
      ? { attribution_required: proposal.attributionRequired }
      : {}),
    ...(proposal.allowedEgressDomains
      ? {
          allowed_egress_domains: [
            ...new Set(
              proposal.allowedEgressDomains.map((d) => d.replace(/[A-Z]/g, (c) => c.toLowerCase()))
            )
          ].sort(byteOrder)
        }
      : {}),
    ...(proposal.durationSeconds !== undefined
      ? { duration_seconds: proposal.durationSeconds }
      : {})
  }
}

/** Refuses any price but zero, before a request leaves the machine. */
export function assertZeroAmount(terms: Readonly<Record<string, unknown>>): void {
  const price = terms.price_minor
  if (price !== undefined && price !== 0) {
    throw new TermsError('Knotport Network grants are free for now; price_minor must be 0.')
  }
}

/** `terms_sha256`: lowercase hex SHA-256 of the canonical JSON of the full `typed_terms`. */
export function typedTermsSha256(terms: Readonly<Record<string, unknown>>): Promise<string> {
  return sha256Hex(canonicalJson(terms))
}

export const TIGHTEN_PRESETS = ['day', 'fifty_per_day', 'pull_only'] as const
export type TightenPreset = (typeof TIGHTEN_PRESETS)[number]

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** The partial terms a preset narrows to; null when it would not narrow these terms. */
export function tightenPresetOverride(
  preset: TightenPreset,
  terms: Readonly<Record<string, unknown>>
): Record<string, unknown> | null {
  if (preset === 'day') {
    const current = num(terms.duration_seconds) ?? TERMS_LIMITS.durationSeconds.default
    return current > 86_400 ? { duration_seconds: 86_400 } : null
  }
  if (preset === 'fifty_per_day') {
    const current = num(terms.quota_requests_per_day) ?? TERMS_LIMITS.dailyQuota.default
    return current > 50 ? { quota_requests_per_day: 50 } : null
  }
  return terms.access_mode === 'both' ? { access_mode: 'pull' } : null
}

/** Several presets combined; later ones win where they overlap. */
export function combineOverrides(
  overrides: readonly (Record<string, unknown> | null)[]
): Record<string, unknown> | null {
  const merged = Object.assign({}, ...overrides.filter(Boolean))
  return Object.keys(merged).length > 0 ? merged : null
}

export type UcpMandatePayload = {
  negotiation_id: string
  resource_id: string
  manifest_digest: string
  terms_sha256: string
  grantee_account_id: string
  decision: 'approve'
  device_id: string
  signed_at: string
  nonce: string
}

/** The signed bytes: ASCII `kp-ucp-mandate/v1`, one NUL, then the UTF-8 canonical payload. */
export function ucpMandateMessage(payload: UcpMandatePayload): Uint8Array {
  const prefix = new TextEncoder().encode(UCP_MANDATE_DOMAIN)
  const body = new TextEncoder().encode(canonicalJson(payload))
  const message = new Uint8Array(prefix.byteLength + 1 + body.byteLength)
  message.set(prefix, 0)
  message[prefix.byteLength] = 0
  message.set(body, prefix.byteLength + 1)
  return message
}

/** UTC RFC 3339 to the second, the form the server's ±300 s window reads. */
export function rfc3339Seconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export type TypedTermsView = {
  accessMode: GrantAccessMode | null
  versionLabel: string | null
  manifestDigest: string | null
  dailyQuota: number | null
  totalQuota: number | null
  rateLimitRpm: number | null
  durationSeconds: number | null
  retention: DataRetention | null
  operations: string[]
  egress: string[]
  priceMinor: number | null
}

/** Reads typed terms for display; anything missing or malformed reads as null. */
export function readTypedTerms(terms: Readonly<Record<string, unknown>> | null): TypedTermsView {
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
  const list = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
  const mode = text(terms?.access_mode)
  const retention = text(terms?.data_retention)
  return {
    accessMode: GRANT_ACCESS_MODES.find((entry) => entry === mode) ?? null,
    versionLabel: text(terms?.version_label),
    manifestDigest: text(terms?.manifest_digest),
    dailyQuota: num(terms?.quota_requests_per_day),
    totalQuota: num(terms?.quota_total_requests),
    rateLimitRpm: num(terms?.rate_limit_rpm),
    durationSeconds: num(terms?.duration_seconds),
    retention: DATA_RETENTION_VALUES.find((entry) => entry === retention) ?? null,
    operations: list(terms?.allowed_operations),
    egress: list(terms?.allowed_egress_domains),
    priceMinor: num(terms?.price_minor)
  }
}
