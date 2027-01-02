// Shared validators, reserved labels, and zero-local-path exposure guards for UCP addressing.

export const KNOTPORT_CANONICAL_ORIGIN = 'https://knotport.com'

export const RESERVED_AUTHORITY_LABELS = [
  'pair',
  'join',
  'invite',
  'contact',
  'add-friend',
  'claim',
  'bot',
  'bots',
  'plugins',
  'group',
  'groups',
  'u',
  'g',
  'net',
  'ucp',
  'api',
  'app',
  'auth',
  'oauth',
  'settings',
  'well-known',
  'admin',
  'system',
  'knotport'
] as const

export const RESERVED_RESOURCE_SLUGS = ['bots', 'well-known', '.well-known'] as const

const RESERVED_AUTHORITY_SET: ReadonlySet<string> = new Set(RESERVED_AUTHORITY_LABELS)
const RESERVED_RESOURCE_SLUG_SET: ReadonlySet<string> = new Set(RESERVED_RESOURCE_SLUGS)

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/
const HANDLE_PATTERN = /^[a-z0-9][a-z0-9_-]{2,29}$/
const ACCOUNT_NUMBER_PATTERN = /^\d{9}$/
const UNLISTED_TOKEN_PATTERN = /^kp_res_[A-Za-z0-9_-]{8,128}$/

const FORBIDDEN_LOCAL_PATH_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s"'`(=])\/(?:Users|home|private|var|tmp|etc|opt|Volumes)\//i,
  /(?:^|[\s"'`(=])~[/\\]/,
  /\bfile:\/\//i,
  /(?:^|[\s"'`(=])\.\.[/\\]/,
  /(?:^|[\s"'`(=])[A-Za-z]:\\/,
  /\\\\[A-Za-z0-9_.-]+\\[A-Za-z0-9_.-]+/,
  /\b(?:sqlite|postgres|postgresql|mysql):\/\//i
]

export const FORBIDDEN_PRIVATE_METADATA_KEYS: ReadonlySet<string> = new Set([
  'local_path',
  'folder',
  'cwd',
  'workspace_path',
  'home_dir',
  'dsn',
  'database_url',
  'sqlite_path',
  'system_prompt',
  'prompts',
  'private_key',
  'password',
  'secret'
])

export type UcpAddressKind =
  | 'account_directory'
  | 'account_resource'
  | 'account_fallback_resource'
  | 'account_bot_profile'
  | 'account_fallback_bot_profile'
  | 'group_directory'
  | 'group_resource'

export type ParsedUcpAddress =
  | { kind: 'account_directory'; handle: string; token?: string }
  | { kind: 'account_resource'; handle: string; resourceSlug: string; token?: string }
  | {
      kind: 'account_fallback_resource'
      accountNumber: string
      resourceSlug: string
      token?: string
    }
  | { kind: 'account_bot_profile'; handle: string; botSlug: string; token?: string }
  | { kind: 'account_fallback_bot_profile'; accountNumber: string; botSlug: string; token?: string }
  | { kind: 'group_directory'; groupSlug: string; token?: string }
  | { kind: 'group_resource'; groupSlug: string; resourceSlug: string; token?: string }

export type UcpAddressParseErrorCode =
  | 'INVALID_URI'
  | 'UNSUPPORTED_SCHEME'
  | 'RESERVED_AUTHORITY'
  | 'INVALID_HANDLE'
  | 'INVALID_ACCOUNT_NUMBER'
  | 'INVALID_GROUP_SLUG'
  | 'INVALID_RESOURCE_SLUG'
  | 'INVALID_TOKEN'

export type UcpAddressParseResult =
  | { ok: true; address: ParsedUcpAddress }
  | { ok: false; code: UcpAddressParseErrorCode; message: string }

export type FormattedUcpAddresses = {
  knotportUri: string
  httpsUrl: string
  ucpProfileUrl: string
  agentCardUrl: string | null
}

export function isReservedAuthorityLabel(label: string): boolean {
  return RESERVED_AUTHORITY_SET.has(label.trim().toLowerCase())
}

export function normalizePublicHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').toLowerCase()
}

export function isValidPublicHandle(handle: string): boolean {
  const normalized = normalizePublicHandle(handle)
  return HANDLE_PATTERN.test(normalized) && !isReservedAuthorityLabel(normalized)
}

/** Sanitizes an arbitrary handle or account ID candidate into a valid UCP authority, or returns null. */
export function sanitizePublicHandleCandidate(raw: string | null | undefined): string | null {
  if (!raw) {
    return null
  }
  const direct = normalizePublicHandle(raw)
  if (isValidAccountNumber(direct) || isValidPublicHandle(direct)) {
    return direct
  }
  const sanitized = direct
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 30)
    .replace(/[-_]+$/g, '')
  if (isValidAccountNumber(sanitized) || isValidPublicHandle(sanitized)) {
    return sanitized
  }
  return null
}

export function isValidAccountNumber(value: string): boolean {
  return ACCOUNT_NUMBER_PATTERN.test(value)
}

export function isValidGroupSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !isReservedAuthorityLabel(slug)
}

export function isValidResourceSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !RESERVED_RESOURCE_SLUG_SET.has(slug)
}

export function isValidUnlistedToken(token: string): boolean {
  return UNLISTED_TOKEN_PATTERN.test(token)
}

export function splitCleanPath(pathname: string): string[] {
  return pathname
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
}

/** Returns true if a string contains a forbidden local filesystem path or database DSN. */
export function containsForbiddenLocalPath(value: string): boolean {
  return FORBIDDEN_LOCAL_PATH_PATTERNS.some((pattern) => pattern.test(value))
}

/** Recursively checks metadata/catalog payloads for forbidden local paths or private keys. */
export function assertNoLocalPathExposure(value: unknown, fieldPath = 'root'): void {
  if (typeof value === 'string') {
    if (containsForbiddenLocalPath(value)) {
      throw new Error(`Forbidden local path or DSN detected at "${fieldPath}".`)
    }
    return
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoLocalPathExposure(value[i], `${fieldPath}[${i}]`)
    }
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_PRIVATE_METADATA_KEYS.has(key.toLowerCase())) {
        throw new Error(`Forbidden private metadata key "${key}" at "${fieldPath}".`)
      }
      assertNoLocalPathExposure(entry, `${fieldPath}.${key}`)
    }
  }
}
