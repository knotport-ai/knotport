import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  assertZeroAmount,
  buildTypedTerms,
  byteOrder,
  combineOverrides,
  readTypedTerms,
  rfc3339Seconds,
  TermsError,
  tightenPresetOverride,
  typedTermsSha256,
  ucpMandateMessage,
  type UcpMandatePayload
} from './network-terms'

const sha256 = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex')

describe('typed terms', () => {
  it('builds zero-amount terms with sorted operations and egress hosts', () => {
    const terms = buildTypedTerms({
      artifactVersionId: 'ver-1',
      accessMode: 'both',
      versionLabel: '1.2.0',
      allowedOperations: ['render', 'extract', 'render', ' '],
      allowedEgressDomains: ['B.example.com', 'a.example.com'],
      quotaRequestsPerDay: 50,
      durationSeconds: 3_600
    })
    expect(terms).toEqual({
      schema: 'com.knotport.terms/1',
      artifact_version_id: 'ver-1',
      version_label: '1.2.0',
      access_mode: 'both',
      price_minor: 0,
      currency: 'USD',
      allowed_operations: ['extract', 'render'],
      allowed_egress_domains: ['a.example.com', 'b.example.com'],
      quota_requests_per_day: 50,
      duration_seconds: 3_600
    })
  })

  it('refuses values the server would refuse, and any price but zero', () => {
    const base = { artifactVersionId: 'ver-1', accessMode: 'pull' as const }
    expect(() => buildTypedTerms({ ...base, quotaRequestsPerDay: 0 })).toThrow(TermsError)
    expect(() => buildTypedTerms({ ...base, quotaRequestsPerDay: 10_001 })).toThrow(TermsError)
    expect(() => buildTypedTerms({ ...base, durationSeconds: 2_592_001 })).toThrow(TermsError)
    expect(() => buildTypedTerms({ ...base, rateLimitRpm: 1.5 })).toThrow(TermsError)
    expect(() => assertZeroAmount({ price_minor: 1 })).toThrow(/price_minor must be 0/)
    expect(() => assertZeroAmount({ price_minor: '0' })).toThrow(TermsError)
    expect(() => assertZeroAmount({ price_minor: 0 })).not.toThrow()
  })

  it('digests the RFC 8785 canonical text, independent of key order', async () => {
    const canonical =
      '{"access_mode":"pull","artifact_version_id":"ver-1","currency":"USD",' +
      '"duration_seconds":86400,"price_minor":0,"quota_requests_per_day":100,' +
      '"schema":"com.knotport.terms/1"}'
    const terms = {
      schema: 'com.knotport.terms/1',
      quota_requests_per_day: 100,
      price_minor: 0,
      duration_seconds: 86_400,
      currency: 'USD',
      artifact_version_id: 'ver-1',
      access_mode: 'pull'
    }
    expect(await typedTermsSha256(terms)).toBe(sha256(canonical))
    // Nested lists keep their order and non-ASCII text stays UTF-8.
    const nested = { b: [3, 1], a: { z: null, y: 'naïve café' } }
    expect(await typedTermsSha256(nested)).toBe(
      sha256('{"a":{"y":"naïve café","z":null},"b":[3,1]}')
    )
  })
})

describe('tightening presets', () => {
  const wide = { access_mode: 'both', quota_requests_per_day: 500, duration_seconds: 604_800 }

  it('narrows only what is wider than the preset', () => {
    expect(tightenPresetOverride('day', wide)).toEqual({ duration_seconds: 86_400 })
    expect(tightenPresetOverride('fifty_per_day', wide)).toEqual({ quota_requests_per_day: 50 })
    expect(tightenPresetOverride('pull_only', wide)).toEqual({ access_mode: 'pull' })
    // Defaults count: 24 h and 100/day unless the terms say otherwise.
    expect(tightenPresetOverride('day', {})).toBeNull()
    expect(tightenPresetOverride('fifty_per_day', {})).toEqual({ quota_requests_per_day: 50 })
    // Invoke-only terms cannot become pull-only; that would change, not narrow, them.
    expect(tightenPresetOverride('pull_only', { access_mode: 'invoke' })).toBeNull()
    expect(tightenPresetOverride('pull_only', { access_mode: 'pull' })).toBeNull()
  })

  it('combines presets into one override, later ones winning', () => {
    const override = combineOverrides([
      tightenPresetOverride('day', wide),
      tightenPresetOverride('fifty_per_day', wide),
      null
    ])
    expect(override).toEqual({ quota_requests_per_day: 50, duration_seconds: 86_400 })
    expect(combineOverrides([null])).toBeNull()
  })

  it('orders text by UTF-8 bytes, as the server sorts its sets', () => {
    // U+FF5E is EF BD 9E in UTF-8 but U+1F600 is F0 9F 98 80; UTF-16 puts the emoji first.
    expect(['\u{1F600}', '\uFF5E'].sort(byteOrder)).toEqual(['\uFF5E', '\u{1F600}'])
    expect(['\u{1F600}', '\uFF5E'].sort()).toEqual(['\u{1F600}', '\uFF5E'])
    expect(['b', 'B', 'a', 'ab'].sort(byteOrder)).toEqual(['B', 'a', 'ab', 'b'])
  })

  it('reads terms for display without trusting their shape', () => {
    expect(readTypedTerms({ access_mode: 'invoke', quota_requests_per_day: '9' })).toMatchObject({
      accessMode: 'invoke',
      dailyQuota: null,
      operations: []
    })
    expect(readTypedTerms(null).accessMode).toBeNull()
  })
})

describe('kp-ucp-mandate/v1', () => {
  const payload: UcpMandatePayload = {
    negotiation_id: 'neg-1',
    resource_id: 'res-1',
    manifest_digest: 'a'.repeat(64),
    terms_sha256: 'b'.repeat(64),
    grantee_account_id: 'acct-2',
    decision: 'approve',
    device_id: 'dev-1',
    signed_at: '2026-12-25T10:00:00Z',
    nonce: '6f1c5a0e-2b7d-4c1e-9d3a-0e5b7c9a1f2d'
  }

  it('is the ASCII domain, one NUL, then the canonical payload', () => {
    const message = ucpMandateMessage(payload)
    const text = new TextDecoder().decode(message)
    const nul = message.indexOf(0)
    expect(text.slice(0, nul)).toBe('kp-ucp-mandate/v1')
    expect(message.filter((byte) => byte === 0)).toHaveLength(1)
    expect(text.slice(nul + 1)).toBe(
      '{"decision":"approve","device_id":"dev-1","grantee_account_id":"acct-2",' +
        `"manifest_digest":"${'a'.repeat(64)}","negotiation_id":"neg-1",` +
        '"nonce":"6f1c5a0e-2b7d-4c1e-9d3a-0e5b7c9a1f2d","resource_id":"res-1",' +
        `"signed_at":"2026-12-25T10:00:00Z","terms_sha256":"${'b'.repeat(64)}"}`
    )
  })

  it('verifies under Ed25519 and fails once any signed field changes', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const signature = sign(null, ucpMandateMessage(payload), privateKey)
    expect(verify(null, ucpMandateMessage(payload), publicKey, signature)).toBe(true)
    const narrowed = { ...payload, terms_sha256: 'c'.repeat(64) }
    expect(verify(null, ucpMandateMessage(narrowed), publicKey, signature)).toBe(false)
  })

  it('stamps UTC to the second', () => {
    expect(rfc3339Seconds(new Date('2026-12-25T10:00:00.789Z'))).toBe('2026-12-25T10:00:00Z')
  })
})
