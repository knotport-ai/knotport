// Every expected digest here was produced by the server's own normalization and RFC 8785
// canonicalizer on the same input, so a match means the owner signs the digest the server checks.
import { describe, expect, it } from 'vitest'
import {
  TermsError,
  combineOverrides,
  tightenPresetOverride,
  typedTermsSha256,
  type TightenPreset
} from './network-terms'
import {
  effectiveTerms,
  normalizeTypedTerms,
  previewEffectiveTerms,
  serverTimestamp
} from './network-terms-normalize'

const VERSION = '7f1c2e9a-0b3d-4c5e-8f6a-1b2c3d4e5f60'

/** A pull grant with every default the server fills, as it stores and returns it. */
const PULL = {
  schema: 'com.knotport.terms/1',
  artifact_version_id: VERSION,
  version_label: '1.2.0',
  manifest_digest: 'a'.repeat(64),
  access_mode: 'pull',
  allowed_operations: [],
  quota_requests_per_day: 100,
  quota_total_requests: null,
  rate_limit_rpm: null,
  data_retention: 'unspecified',
  attribution_required: false,
  allowed_egress_domains: [],
  duration_seconds: 86_400,
  grant_expires_at: null,
  price_minor: 0,
  currency: 'USD'
}

/** Wide terms an owner tightens with the presets. */
const WIDE = {
  ...PULL,
  access_mode: 'both',
  allowed_operations: ['render', 'summarize'],
  quota_requests_per_day: 500,
  duration_seconds: 604_800
}

const finalDigest = (terms: Record<string, unknown>, override: Record<string, unknown> | null) =>
  typedTermsSha256(effectiveTerms(terms, override))

describe('typed terms normalized as the server normalizes them', () => {
  it('reproduces the server digest for 24 h, 50/day, Pull only and all three', async () => {
    const cases: [TightenPreset[], string][] = [
      [['day'], '172da66f9cd7f5cddd1bca6db79f9396bdea8210de8ec87eef4395142b697b71'],
      [['fifty_per_day'], 'f3b94cddd502f5fff89e95f985a92c3a49b1e9c9c91493048745ba9f4435ccb5'],
      [['pull_only'], '3c0a4254887dfbc29f4c0fef93e78b91b548ef0264657ae1e7783004edcaf6ee'],
      [
        ['day', 'fifty_per_day', 'pull_only'],
        '64d8d1d994f4aa2a67b37544ac7598fa9d6820af763e7ada469d75fd1bca9bc0'
      ]
    ]
    for (const [presets, expected] of cases) {
      const override = combineOverrides(
        presets.map((preset) => tightenPresetOverride(preset, WIDE))
      )
      expect(await finalDigest(WIDE, override)).toBe(expected)
    }
    // Pull only keeps the operations: the server fills or trims them only for invoke access.
    expect(effectiveTerms(WIDE, { access_mode: 'pull' }).allowed_operations).toEqual([
      'render',
      'summarize'
    ])
  })

  it('leaves stored terms unchanged, so their digest is the stored one', async () => {
    expect(normalizeTypedTerms(WIDE)).toEqual(WIDE)
    expect(normalizeTypedTerms(PULL)).toEqual(PULL)
  })

  it('fills every default the server fills', async () => {
    const sparse = {
      artifact_version_id: VERSION.toUpperCase(),
      version_label: '1.2.0',
      manifest_digest: 'a'.repeat(64),
      access_mode: 'pull',
      price_minor: 0
    }
    expect(normalizeTypedTerms(sparse)).toEqual(PULL)
    expect(await finalDigest(PULL, { duration_seconds: 3_600 })).toBe(
      'a25a3f54bc6b857b8ffbf9031a86e3bb51a2cf651d6bc2db7d6929c77c88b714'
    )
  })

  it('keeps operation sets deduplicated and in UTF-8 byte order', async () => {
    const stored = {
      ...PULL,
      access_mode: 'invoke',
      allowed_operations: ['Zeta', 'alpha', 'render', 'éclair', '\uFF5Ewide', '\u{1F600}emoji']
    }
    const override = {
      allowed_operations: ['\u{1F600}emoji', '\uFF5Ewide', 'éclair', 'alpha', 'Zeta', 'alpha']
    }
    expect(effectiveTerms(stored, override).allowed_operations).toEqual([
      'Zeta',
      'alpha',
      'éclair',
      '\uFF5Ewide',
      '\u{1F600}emoji'
    ])
    expect(await finalDigest(stored, override)).toBe(
      'b01f4a3dd2114198df60caff134de90e92c6357950669c54755036c91b13edc8'
    )
  })

  it('lowers ASCII letters in egress hosts, then deduplicates and sorts them', async () => {
    const stored = {
      ...PULL,
      access_mode: 'both',
      allowed_operations: ['render'],
      allowed_egress_domains: ['api.example.com', 'cdn.example.org']
    }
    const override = { allowed_egress_domains: ['API.EXAMPLE.COM', 'api.example.com'] }
    expect(effectiveTerms(stored, override).allowed_egress_domains).toEqual(['api.example.com'])
    expect(await finalDigest(stored, override)).toBe(
      'b781c8cc75b210750a25463008d24a6b624afc93297741936a05716278e12681'
    )
  })

  it('writes grant_expires_at as UTC with only the fractional digits it needs', async () => {
    expect(serverTimestamp('2027-01-05T12:00:00.000Z')).toBe('2027-01-05T12:00:00Z')
    expect(serverTimestamp('2027-01-05T12:00:00.100000Z')).toBe('2027-01-05T12:00:00.100Z')
    expect(serverTimestamp('2027-01-05T12:00:00.12Z')).toBe('2027-01-05T12:00:00.120Z')
    expect(serverTimestamp('2027-01-01T01:00:00+02:00')).toBe('2026-12-31T23:00:00Z')
    expect(serverTimestamp('2027-01-05T12:00:00+0200')).toBe('2027-01-05T10:00:00Z')
    expect(serverTimestamp('2027-01-05 12:00:00-00:30')).toBe('2027-01-05T12:30:00Z')
    expect(serverTimestamp('2027-01-05t12:00:00.0000000001z')).toBe('2027-01-05T12:00:00Z')
    expect(serverTimestamp('2027-01-05T12:00:00.1234567891Z')).toBe(
      '2027-01-05T12:00:00.123456789Z'
    )
    expect(() => serverTimestamp('2027-02-30T00:00:00Z')).toThrow(TermsError)
    // The server keeps a leap second as :60; it is refused here rather than signed differently.
    expect(() => serverTimestamp('2027-01-05T12:00:60Z')).toThrow(TermsError)
    expect(() => serverTimestamp('2027-01-05')).toThrow(TermsError)
    const cases: [string, string, string][] = [
      [
        '2027-01-05T12:00:00Z',
        '2027-01-04T15:00:00.500+03:00',
        '4b588e1d1dfdc10d35c3241b306f942dc19c90c6723c26b17fd4045e3b7f22da'
      ],
      [
        '2027-01-05T12:00:00.100Z',
        '2027-01-04T12:00:00.123456Z',
        '4eade0566e55fccefc9f36850310603f78d0b3f7a5d3648bbf43a31af4cb20e9'
      ],
      [
        '2027-01-05T12:00:00.120Z',
        '2027-01-04T12:00:00.123456789Z',
        '8dc5b33b0bedf3630cc3d6c1bc4238f66e4dbbeecf5e774d3c3ffca2fd548c8c'
      ]
    ]
    for (const [stored, narrowed, expected] of cases) {
      const terms = { ...PULL, grant_expires_at: stored }
      expect(await finalDigest(terms, { grant_expires_at: narrowed })).toBe(expected)
    }
  })

  it('reads nulls and ID forms as the server reads them', async () => {
    const identity = { version_label: null, schema: null, currency: null, duration_seconds: 7_200 }
    expect(await finalDigest(PULL, identity)).toBe(
      'cb3243b86e2aded740a96a58dc82f5c9d2f899da8436debb47920db800f4e60e'
    )
    expect(
      await finalDigest(
        { ...PULL, quota_total_requests: 1_000 },
        { rate_limit_rpm: 60, quota_total_requests: 200 }
      )
    ).toBe('0a0bf79852712a3aec8c37e668beea8c077d3a30330fd55e7e62b767443a85ab')
    expect(
      await finalDigest(
        { ...PULL, attribution_required: true },
        { attribution_required: true, data_retention: 'session_only' }
      )
    ).toBe('f4eaa491a5c0629c015a336c8134ceef82eb2fbc2815e6aa7454d46f7f3752ec')
    const simpleId = {
      artifact_version_id: '7F1C2E9A0B3D4C5E8F6A1B2C3D4E5F60',
      duration_seconds: 60
    }
    expect(await finalDigest(PULL, simpleId)).toBe(
      '87b9cf0d400e8faf599de85fefaf20f13afa1cc1b2b20c487567ce69edb5901b'
    )
  })

  it('refuses, before anything is signed, every override the server refuses', () => {
    const refused: Record<string, unknown>[] = [
      { note: 'x' },
      { price_minor: 5 },
      { data_retention: null },
      { attribution_required: null },
      { allowed_operations: null },
      { version_label: '9.9.9' },
      { artifact_version_id: '00000000-0000-0000-0000-000000000001' },
      { allowed_egress_domains: ['1.2.3.4'] },
      { currency: 'usd' },
      { quota_requests_per_day: 0 },
      { duration_seconds: 2_592_001 }
    ]
    for (const override of refused) {
      expect(() => effectiveTerms(PULL, override), JSON.stringify(override)).toThrow(TermsError)
    }
    // Invoke terms with no operations would be filled from the version's own list, unseen here.
    const invoke = { ...PULL, access_mode: 'invoke', allowed_operations: ['render'] }
    expect(() => effectiveTerms(invoke, { allowed_operations: [] })).toThrow(TermsError)
  })

  it('previews refused terms as the plain merge instead of failing the card', () => {
    expect(previewEffectiveTerms(PULL, { note: 'x' })).toMatchObject({ note: 'x' })
    expect(previewEffectiveTerms(WIDE, { duration_seconds: 86_400 })).toMatchObject({
      duration_seconds: 86_400
    })
  })
})
