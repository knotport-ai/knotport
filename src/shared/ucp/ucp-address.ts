// Canonical dual addressing (`knotport://` <-> `https://knotport.com/`) parser and formatter
// matching `knotport-server` Phase 7a (`docs/api-phase7a.md`).
import { parseKnotportHttpsUrl } from './ucp-address-https'
import {
  KNOTPORT_CANONICAL_ORIGIN,
  isReservedAuthorityLabel,
  isValidAccountNumber,
  isValidGroupSlug,
  isValidPublicHandle,
  isValidResourceSlug,
  isValidUnlistedToken,
  normalizePublicHandle,
  splitCleanPath,
  type FormattedUcpAddresses,
  type ParsedUcpAddress,
  type UcpAddressParseResult
} from './ucp-address-validators'

export * from './ucp-address-validators'

function withOptionalToken<T extends ParsedUcpAddress>(
  address: T,
  token?: string
): UcpAddressParseResult {
  return { ok: true, address: token ? { ...address, token } : address }
}

function parseOptionalToken(
  searchParams: URLSearchParams
): { ok: true; token?: string } | { ok: false; code: 'INVALID_TOKEN'; message: string } {
  const raw = searchParams.get('token')
  if (raw === null) {
    return { ok: true }
  }
  if (!isValidUnlistedToken(raw)) {
    return {
      ok: false,
      code: 'INVALID_TOKEN',
      message: 'Unlisted capability token must start with kp_res_ and contain valid characters.'
    }
  }
  return { ok: true, token: raw }
}

function parseKnotportUri(url: URL, token?: string): UcpAddressParseResult {
  const authority = decodeURIComponent(url.hostname)
  const segments = splitCleanPath(decodeURIComponent(url.pathname))
  if (!authority) {
    return { ok: false, code: 'INVALID_URI', message: 'Missing authority in knotport:// URI.' }
  }

  const lowerAuthority = authority.toLowerCase()
  if (lowerAuthority === 'group') {
    if (segments.length < 1 || segments.length > 2) {
      return {
        ok: false,
        code: 'INVALID_URI',
        message: 'Group URI must be knotport://group/<group-slug>[/<slug>].'
      }
    }
    const groupSlug = segments[0]!
    if (isReservedAuthorityLabel(groupSlug)) {
      return {
        ok: false,
        code: 'RESERVED_AUTHORITY',
        message: `Group slug "${groupSlug}" is reserved.`
      }
    }
    if (!isValidGroupSlug(groupSlug)) {
      return {
        ok: false,
        code: 'INVALID_GROUP_SLUG',
        message: `Invalid group slug "${groupSlug}".`
      }
    }
    if (segments.length === 1) {
      return withOptionalToken({ kind: 'group_directory', groupSlug }, token)
    }
    const resourceSlug = segments[1]!
    if (!isValidResourceSlug(resourceSlug)) {
      return {
        ok: false,
        code: 'INVALID_RESOURCE_SLUG',
        message: `Invalid resource slug "${resourceSlug}".`
      }
    }
    return withOptionalToken({ kind: 'group_resource', groupSlug, resourceSlug }, token)
  }

  if (lowerAuthority === 'u') {
    if (segments.length < 2 || segments.length > 3) {
      return {
        ok: false,
        code: 'INVALID_URI',
        message: 'Account fallback URI must be knotport://u/<account_number>/<slug>.'
      }
    }
    const accountNumber = segments[0]!
    if (!isValidAccountNumber(accountNumber)) {
      return {
        ok: false,
        code: 'INVALID_ACCOUNT_NUMBER',
        message: `Invalid 9-digit account number "${accountNumber}".`
      }
    }
    if (segments.length === 3 && segments[1] === 'bots') {
      const botSlug = segments[2]!
      if (!isValidResourceSlug(botSlug)) {
        return {
          ok: false,
          code: 'INVALID_RESOURCE_SLUG',
          message: `Invalid bot slug "${botSlug}".`
        }
      }
      return withOptionalToken(
        { kind: 'account_fallback_bot_profile', accountNumber, botSlug },
        token
      )
    }
    if (segments.length !== 2) {
      return { ok: false, code: 'INVALID_URI', message: 'Invalid account fallback URI path.' }
    }
    const resourceSlug = segments[1]!
    if (!isValidResourceSlug(resourceSlug)) {
      return {
        ok: false,
        code: 'INVALID_RESOURCE_SLUG',
        message: `Invalid resource slug "${resourceSlug}".`
      }
    }
    return withOptionalToken(
      { kind: 'account_fallback_resource', accountNumber, resourceSlug },
      token
    )
  }

  if (isReservedAuthorityLabel(authority)) {
    return {
      ok: false,
      code: 'RESERVED_AUTHORITY',
      message: `Authority "${authority}" is reserved.`
    }
  }
  if (authority.startsWith('@') || !isValidPublicHandle(authority)) {
    return { ok: false, code: 'INVALID_HANDLE', message: `Invalid Knotport handle "${authority}".` }
  }
  const normalizedHandle = normalizePublicHandle(authority)
  if (segments.length === 0) {
    return withOptionalToken({ kind: 'account_directory', handle: normalizedHandle }, token)
  }
  if (segments.length === 1) {
    const resourceSlug = segments[0]!
    if (!isValidResourceSlug(resourceSlug)) {
      return {
        ok: false,
        code: 'INVALID_RESOURCE_SLUG',
        message: `Invalid resource slug "${resourceSlug}".`
      }
    }
    return withOptionalToken(
      { kind: 'account_resource', handle: normalizedHandle, resourceSlug },
      token
    )
  }
  if (segments.length === 2 && segments[0] === 'bots') {
    const botSlug = segments[1]!
    if (!isValidResourceSlug(botSlug)) {
      return { ok: false, code: 'INVALID_RESOURCE_SLUG', message: `Invalid bot slug "${botSlug}".` }
    }
    return withOptionalToken(
      { kind: 'account_bot_profile', handle: normalizedHandle, botSlug },
      token
    )
  }

  return { ok: false, code: 'INVALID_URI', message: 'Unsupported knotport:// URI path.' }
}

/** Parses either a `knotport://` URI or a canonical `https://knotport.com/...` URL. */
export function parseUcpAddress(rawInput: string): UcpAddressParseResult {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return { ok: false, code: 'INVALID_URI', message: 'Address must not be empty.' }
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, code: 'INVALID_URI', message: `Malformed URI: "${trimmed}".` }
  }

  const tokenResult = parseOptionalToken(url.searchParams)
  if (!tokenResult.ok) {
    return tokenResult
  }
  if (url.protocol === 'knotport:') {
    return parseKnotportUri(url, tokenResult.token)
  }
  if (url.protocol === 'https:') {
    return parseKnotportHttpsUrl(url, tokenResult.token)
  }
  return {
    ok: false,
    code: 'UNSUPPORTED_SCHEME',
    message: `Unsupported scheme "${url.protocol}"; expected knotport: or https:.`
  }
}

/** Formats a validated UCP address into its canonical `knotport://` URI, HTTPS URL, and UCP URLs. */
export function formatUcpAddress(
  address: ParsedUcpAddress,
  origin: string = KNOTPORT_CANONICAL_ORIGIN
): FormattedUcpAddresses {
  const baseOrigin = origin.replace(/\/+$/, '')
  const query = address.token ? `?token=${encodeURIComponent(address.token)}` : ''
  let knotportPath: string
  let httpsPath: string
  let supportsAgentCard = false

  switch (address.kind) {
    case 'account_directory':
      knotportPath = address.handle
      httpsPath = `/@${address.handle}`
      break
    case 'account_resource':
      knotportPath = `${address.handle}/${address.resourceSlug}`
      httpsPath = `/@${address.handle}/${address.resourceSlug}`
      supportsAgentCard = true
      break
    case 'account_fallback_resource':
      knotportPath = `u/${address.accountNumber}/${address.resourceSlug}`
      httpsPath = `/u/${address.accountNumber}/${address.resourceSlug}`
      supportsAgentCard = true
      break
    case 'account_bot_profile':
      knotportPath = `${address.handle}/bots/${address.botSlug}`
      httpsPath = `/@${address.handle}/bots/${address.botSlug}`
      supportsAgentCard = true
      break
    case 'account_fallback_bot_profile':
      knotportPath = `u/${address.accountNumber}/bots/${address.botSlug}`
      httpsPath = `/u/${address.accountNumber}/bots/${address.botSlug}`
      supportsAgentCard = true
      break
    case 'group_directory':
      knotportPath = `group/${address.groupSlug}`
      httpsPath = `/g/${address.groupSlug}`
      break
    case 'group_resource':
      knotportPath = `group/${address.groupSlug}/${address.resourceSlug}`
      httpsPath = `/g/${address.groupSlug}/${address.resourceSlug}`
      supportsAgentCard = true
      break
  }

  return {
    knotportUri: `knotport://${knotportPath}${query}`,
    httpsUrl: `${baseOrigin}${httpsPath}${query}`,
    ucpProfileUrl: `${baseOrigin}${httpsPath}/.well-known/ucp`,
    agentCardUrl: supportsAgentCard ? `${baseOrigin}${httpsPath}/.well-known/agent-card.json` : null
  }
}
