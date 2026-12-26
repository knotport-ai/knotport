// The server's normalization of `com.knotport.terms/1`, reproduced exactly so the digest an owner
// signs is the digest the server computes. The server lays an approval's override over the stored
// terms, fills every default, keeps operations and egress hosts as sets sorted by UTF-8 bytes, and
// writes the expiry as UTC RFC 3339 with only the fractional digits it needs. Terms it would refuse,
// or could fill from data this machine does not hold, are refused here before anything is signed.
import { DATA_RETENTION_VALUES, GRANT_ACCESS_MODES, type DataRetention } from './network-grant-wire'
import { TERMS_LIMITS, TYPED_TERMS_SCHEMA, TermsError, byteOrder } from './network-terms'

/** Every field the server's terms carry; any other key is refused there, so it is refused here. */
export const TYPED_TERMS_KEYS = [
  'schema',
  'artifact_version_id',
  'version_label',
  'manifest_digest',
  'access_mode',
  'allowed_operations',
  'quota_requests_per_day',
  'quota_total_requests',
  'rate_limit_rpm',
  'data_retention',
  'attribution_required',
  'allowed_egress_domains',
  'duration_seconds',
  'grant_expires_at',
  'price_minor',
  'currency'
] as const

type Terms = Readonly<Record<string, unknown>>

const absent = (value: unknown): boolean => value === undefined || value === null

/** An optional text field: missing or null takes the default, as the server's `Option` does. */
function optionalText(terms: Terms, key: string, fallback: string): string {
  const value = terms[key]
  if (absent(value)) {
    return fallback
  }
  if (typeof value !== 'string') {
    throw new TermsError(`${key} must be text.`)
  }
  return value
}

/** A field with a default only when it is missing; the server refuses an explicit null. */
function defaulted<T>(
  terms: Terms,
  key: string,
  fallback: T,
  valid: (value: unknown) => value is T
): T {
  const value = terms[key]
  if (value === undefined) {
    return fallback
  }
  if (!valid(value)) {
    throw new TermsError(`${key} is not a valid value.`)
  }
  return value
}

function whole(terms: Terms, key: string, min: number, max: number): number | null {
  const value = terms[key]
  if (absent(value)) {
    return null
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new TermsError(`${key} must be a whole number from ${min} to ${max}.`)
  }
  return value
}

/** A set of strings in UTF-8 byte order, the order of the server's sorted sets. */
function stringSet(terms: Terms, key: string, map: (entry: string) => string = (e) => e): string[] {
  const value = terms[key]
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
    throw new TermsError(`${key} must be a list of text.`)
  }
  return [...new Set(value.map(map))].sort(byteOrder)
}

const UUID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i

function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new TermsError('artifact_version_id must be a version ID.')
  }
  const hex = value.replaceAll('-', '').toLowerCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:([Zz])|([+-])(\d{2}):?(\d{2}))$/

/** UTC RFC 3339 with a `Z`, and 0, 3, 6 or 9 fractional digits: whatever the nanoseconds need. */
export function serverTimestamp(value: string): string {
  const match = TIMESTAMP.exec(value)
  if (!match) {
    throw new TermsError('grant_expires_at must be an RFC 3339 time.')
  }
  const [, y, mo, d, h, mi, s, fraction = '', zulu, sign, offsetH = '0', offsetM = '0'] = match
  const parts = [y, mo, d, h, mi, s].map(Number)
  const local = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5])
  const check = new Date(local)
  if (
    check.getUTCMonth() !== parts[1] - 1 ||
    check.getUTCDate() !== parts[2] ||
    check.getUTCHours() !== parts[3] ||
    check.getUTCMinutes() !== parts[4] ||
    parts[5] > 59 ||
    Number(offsetH) > 23 ||
    Number(offsetM) > 59
  ) {
    throw new TermsError('grant_expires_at must be an RFC 3339 time.')
  }
  const offset = zulu ? 0 : (sign === '-' ? -1 : 1) * (Number(offsetH) * 60 + Number(offsetM))
  const utc = new Date(local - offset * 60_000).toISOString().slice(0, 19)
  const nanos = fraction.slice(0, 9).padEnd(9, '0')
  const digits = /^0+$/.test(nanos)
    ? ''
    : nanos.endsWith('000000')
      ? nanos.slice(0, 3)
      : nanos.endsWith('000')
        ? nanos.slice(0, 6)
        : nanos
  return `${utc}${digits ? `.${digits}` : ''}Z`
}

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4 = new RegExp(`^${OCTET}(?:\\.${OCTET}){3}$`)

function validHostname(host: string): boolean {
  return (
    host.length <= 253 &&
    host.includes('.') &&
    !IPV4.test(host) &&
    host
      .split('.')
      .every(
        (label) =>
          label.length >= 1 &&
          label.length <= 63 &&
          !label.startsWith('-') &&
          !label.endsWith('-') &&
          /^[A-Za-z0-9-]+$/.test(label)
      )
  )
}

/**
 * The server's normalized terms, all sixteen fields, from terms that already name their version
 * (the stored terms of a negotiation, with or without an override laid on). Throws a `TermsError`
 * for anything the server would refuse or would fill from the artifact's own record.
 */
export function normalizeTypedTerms(terms: Terms): Record<string, unknown> {
  const unknown = Object.keys(terms).filter((key) => !TYPED_TERMS_KEYS.some((name) => name === key))
  if (unknown.length > 0) {
    throw new TermsError(`Typed terms do not have ${unknown.join(', ')}.`)
  }
  if (terms.price_minor !== 0) {
    throw new TermsError('Knotport Network grants are free for now; price_minor must be 0.')
  }
  if (optionalText(terms, 'schema', TYPED_TERMS_SCHEMA) !== TYPED_TERMS_SCHEMA) {
    throw new TermsError(`schema must be ${TYPED_TERMS_SCHEMA}.`)
  }
  const accessMode = GRANT_ACCESS_MODES.find((mode) => mode === terms.access_mode)
  if (!accessMode) {
    throw new TermsError('access_mode must be pull, invoke or both.')
  }
  const retention = defaulted<DataRetention>(
    terms,
    'data_retention',
    'unspecified',
    (value): value is DataRetention => DATA_RETENTION_VALUES.some((entry) => entry === value)
  )
  const attribution = defaulted<boolean>(
    terms,
    'attribution_required',
    false,
    (value): value is boolean => typeof value === 'boolean'
  )
  const operations = stringSet(terms, 'allowed_operations')
  if (accessMode !== 'pull' && operations.length === 0) {
    // The server would fill in every operation the version declares, which this machine cannot see.
    throw new TermsError('Name the operations this grant may invoke.')
  }
  // Only ASCII letters are lowered, as the server does; anything else fails the hostname check.
  const egress = stringSet(terms, 'allowed_egress_domains', (host) =>
    host.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
  )
  if (!egress.every(validHostname)) {
    throw new TermsError('allowed_egress_domains must be host names.')
  }
  const currency = optionalText(terms, 'currency', 'USD')
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new TermsError('currency must be a three-letter ISO 4217 code in capitals, such as USD.')
  }
  const label = terms.version_label
  const digest = terms.manifest_digest
  if (typeof label !== 'string' || typeof digest !== 'string') {
    throw new TermsError('The terms do not name the version they cover.')
  }
  const limits = TERMS_LIMITS
  const expires = terms.grant_expires_at
  return {
    schema: TYPED_TERMS_SCHEMA,
    artifact_version_id: uuid(terms.artifact_version_id),
    version_label: label,
    manifest_digest: digest,
    access_mode: accessMode,
    allowed_operations: operations,
    quota_requests_per_day:
      whole(terms, 'quota_requests_per_day', limits.dailyQuota.min, limits.dailyQuota.max) ??
      limits.dailyQuota.default,
    quota_total_requests: whole(
      terms,
      'quota_total_requests',
      limits.totalQuota.min,
      limits.totalQuota.max
    ),
    rate_limit_rpm: whole(
      terms,
      'rate_limit_rpm',
      limits.rateLimitRpm.min,
      limits.rateLimitRpm.max
    ),
    data_retention: retention,
    attribution_required: attribution,
    allowed_egress_domains: egress,
    duration_seconds:
      whole(terms, 'duration_seconds', limits.durationSeconds.min, limits.durationSeconds.max) ??
      limits.durationSeconds.default,
    grant_expires_at: absent(expires)
      ? null
      : serverTimestamp(typeof expires === 'string' ? expires : ''),
    price_minor: 0,
    currency
  }
}

/** Fields that name the covered version: an override may repeat them but never change them. */
const IDENTITY_KEYS = ['schema', 'version_label', 'manifest_digest'] as const

/** The terms the server will hold after an approval: the override over the stored terms, normalized. */
export function effectiveTerms(
  terms: Terms,
  override: Terms | null | undefined
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...terms, ...override }
  for (const key of IDENTITY_KEYS) {
    // The server checks these against the version's own record and keeps the record's value.
    if (absent(merged[key])) {
      merged[key] = terms[key]
    } else if (merged[key] !== terms[key] && !(key === 'schema' && absent(terms[key]))) {
      throw new TermsError('An approval cannot change the version the terms cover.')
    }
  }
  if (override && 'artifact_version_id' in override) {
    if (uuid(override.artifact_version_id) !== uuid(terms.artifact_version_id)) {
      throw new TermsError('An approval cannot change the version the terms cover.')
    }
  }
  return normalizeTypedTerms(merged)
}

/** The same terms for display; terms the server would refuse read as the plain merge. */
export function previewEffectiveTerms(
  terms: Terms,
  override: Terms | null | undefined
): Record<string, unknown> {
  try {
    return effectiveTerms(terms, override)
  } catch {
    return { ...terms, ...override }
  }
}
