// Server-shaped negotiation and grant bodies for the grant tests, valid under the wire schemas.
export function negotiationFixture(overrides: Record<string, unknown> = {}) {
  return {
    negotiation_id: 'neg-1',
    resource_id: 'res-1',
    version: 1,
    state: 'awaiting_signoff',
    terms_sha256: 'd'.repeat(64),
    typed_terms: { access_mode: 'pull', price_minor: 0 },
    requester_account_id: 'acct-2',
    ...overrides
  }
}

export function grantFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'grant-1',
    resource_id: 'res-1',
    artifact_version_id: 'ver-1',
    manifest_digest: 'a'.repeat(64),
    grantor_account_id: 'acct-1',
    grantee_account_id: 'acct-2',
    access_mode: 'both',
    allowed_operations: ['render'],
    quota_requests_per_day: 100,
    remaining_daily_quota: 100,
    status: 'active',
    expires_at: '2099-01-01T00:00:00Z',
    ...overrides
  }
}
