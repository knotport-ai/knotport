export type ResourceKind =
  | 'website'
  | 'database'
  | 'service'
  | 'bot_capability'
  | 'document_collection'

export type VisibilityTier =
  | 'private'
  | 'group'
  | 'contacts'
  | 'unlisted_link'
  | 'public_discoverable'

export type AbuseReportReason =
  | 'malware'
  | 'phishing'
  | 'spam'
  | 'impersonation'
  | 'copyright'
  | 'illegal_content'
  | 'other'

export const RESOURCE_KINDS: readonly ResourceKind[] = [
  'website',
  'database',
  'service',
  'bot_capability',
  'document_collection'
]

export const VISIBILITY_TIERS: readonly VisibilityTier[] = [
  'private',
  'group',
  'contacts',
  'unlisted_link',
  'public_discoverable'
]

export const ABUSE_REPORT_REASONS: readonly AbuseReportReason[] = [
  'malware',
  'phishing',
  'spam',
  'impersonation',
  'copyright',
  'illegal_content',
  'other'
]

export const DEFAULT_PUBLISHER_TERMS_VERSION = '2026-12-01'

export type StoredCredentials = {
  token: string
  serverUrl: string
  tokenId?: string
  tokenPrefix?: string
  accountId?: string
  scopes?: string[]
  expiresAt?: string
  savedAt: string
}

export type ResolvedAuth = {
  token: string
  serverUrl: string
  source: 'env' | 'file'
  tokenId?: string
  tokenPrefix?: string
  accountId?: string
  scopes?: string[]
  expiresAt?: string
}

export type DeviceCodeRequest = {
  clientId?: string
  scopes?: string[]
  deviceName?: string
}

export type DeviceCodeResponse = {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete?: string
  expires_in: number
  interval: number
  scope?: string
}

export type DeviceTokenIssued = {
  access_token: string
  token_type: string
  token_id?: string
  token_prefix?: string
  scope?: string
  scopes?: string[]
  expires_in?: number
  expires_at?: string
  account_id?: string
}

export type DeviceTokenPollResult =
  | { status: 'issued'; token: DeviceTokenIssued }
  | { status: 'authorization_pending'; description?: string }
  | { status: 'slow_down'; description?: string }
  | { status: 'access_denied'; description?: string }
  | { status: 'expired_token'; description?: string }
  | { status: 'invalid_grant'; description?: string }

export type PatSummary = {
  token_id: string
  token_prefix: string
  name?: string
  scopes: string[]
  created_at?: string
  expires_at?: string
  last_used_at?: string | null
  revoked_at?: string | null
}

export type DiscoverParams = {
  q?: string
  kind?: ResourceKind
  capability?: string
  tag?: string
  category?: string
  scope?: string
  onlineOnly?: boolean
  limit?: number
  offset?: number
}

export type DiscoveryItem = {
  resource_id: string
  canonical_uri: string
  https_url: string
  ucp_profile_url: string
  owner_display_name: string
  resource_kind: ResourceKind
  visibility_tier: VisibilityTier
  title: string
  summary: string
  category?: string
  tags: string[]
  capabilities: string[]
  transports: string[]
  currency?: string
  price_min_minor?: number
  price_max_minor?: number
  host_online: boolean
  indexed_at: string
}

export type DiscoverResponse = {
  items: DiscoveryItem[]
  total: number
  limit: number
  offset: number
}

export type ResolveResponse = {
  resource_id?: string
  canonical_uri?: string
  https_url?: string
  ucp_profile_url?: string
  snapshot_url?: string
  title?: string
  summary?: string
  resource_kind?: ResourceKind
  visibility_tier?: VisibilityTier
  owner_display_name?: string
  host_online?: boolean
  capabilities?: string[]
  transports?: string[]
  [key: string]: unknown
}

export type AttestationRecord = {
  account_id?: string
  terms_version: string
  attested_at: string
}

export type PublishResourceInput = {
  owner_kind: 'account' | 'group'
  resource_slug: string
  resource_kind: ResourceKind
  title: string
  summary: string
  visibility_tier: VisibilityTier
  tags?: string[]
  category?: string
  client_operation_id?: string
}

export type PublishedResource = {
  resource_id: string
  canonical_uri?: string
  https_url?: string
  ucp_profile_url?: string
  resource_slug?: string
  resource_kind?: ResourceKind
  title?: string
  visibility_tier?: VisibilityTier
  status?: string
  [key: string]: unknown
}

export type SnapshotUploadResult = {
  resource_id?: string
  snapshot_url?: string
  content_type?: string
  byte_size?: number
  content_sha256?: string
  [key: string]: unknown
}

export type AbuseReportInput = {
  resource_id: string
  reason: AbuseReportReason
  details?: string
}

export type AbuseReportResponse = {
  report_id: string
  resource_id: string
  reason: string
  status: string
  created_at?: string
}

export type PreflightFinding = {
  category: 'secret' | 'local_path' | 'unsafe_html' | 'mime' | 'size'
  rule: string
  file: string
  line?: number
  message: string
  remediation: string
}

export type PreflightSnapshotResult = {
  ok: boolean
  findings: PreflightFinding[]
  entryFile?: string
  contentType?: string
  byteSize?: number
  sha256?: string
  content?: Buffer
}

export class NetworkApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: Record<string, unknown>

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'NetworkApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}
