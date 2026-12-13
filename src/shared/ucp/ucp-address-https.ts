// HTTPS `https://knotport.com/...` parser for canonical UCP addresses.
import {
  isReservedAuthorityLabel,
  isValidAccountNumber,
  isValidGroupSlug,
  isValidPublicHandle,
  isValidResourceSlug,
  normalizePublicHandle,
  splitCleanPath,
  type ParsedUcpAddress,
  type UcpAddressParseResult
} from './ucp-address-validators'

function withOptionalToken<T extends ParsedUcpAddress>(
  address: T,
  token?: string
): UcpAddressParseResult {
  return { ok: true, address: token ? { ...address, token } : address }
}

function stripWellKnownSuffix(rawSegments: string[]): string[] {
  const secondLast = rawSegments.at(-2)
  const last = rawSegments.at(-1)
  if (
    rawSegments.length >= 2 &&
    secondLast === '.well-known' &&
    (last === 'ucp' || last === 'agent-card.json')
  ) {
    return rawSegments.slice(0, -2)
  }
  return rawSegments
}

export function parseKnotportHttpsUrl(url: URL, token?: string): UcpAddressParseResult {
  const host = url.hostname.toLowerCase()
  if (host !== 'knotport.com' && host !== 'www.knotport.com') {
    return {
      ok: false,
      code: 'INVALID_URI',
      message: `Unsupported HTTPS host "${url.hostname}"; expected knotport.com.`
    }
  }

  const segments = stripWellKnownSuffix(splitCleanPath(decodeURIComponent(url.pathname)))
  if (segments.length === 0) {
    return { ok: false, code: 'INVALID_URI', message: 'Missing path in knotport.com URL.' }
  }

  const first = segments[0]!
  if (first.startsWith('@')) {
    const rawHandle = first.slice(1)
    if (isReservedAuthorityLabel(rawHandle)) {
      return {
        ok: false,
        code: 'RESERVED_AUTHORITY',
        message: `Handle "${rawHandle}" is reserved.`
      }
    }
    if (rawHandle.startsWith('@') || !isValidPublicHandle(rawHandle)) {
      return {
        ok: false,
        code: 'INVALID_HANDLE',
        message: `Invalid Knotport handle "${rawHandle}".`
      }
    }
    const handle = normalizePublicHandle(rawHandle)
    if (segments.length === 1) {
      return withOptionalToken({ kind: 'account_directory', handle }, token)
    }
    if (segments.length === 2) {
      const resourceSlug = segments[1]!
      if (!isValidResourceSlug(resourceSlug)) {
        return {
          ok: false,
          code: 'INVALID_RESOURCE_SLUG',
          message: `Invalid resource slug "${resourceSlug}".`
        }
      }
      return withOptionalToken({ kind: 'account_resource', handle, resourceSlug }, token)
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
      return withOptionalToken({ kind: 'account_bot_profile', handle, botSlug }, token)
    }
    return { ok: false, code: 'INVALID_URI', message: 'Unsupported account URL path.' }
  }

  if (first === 'g') {
    if (segments.length < 2 || segments.length > 3) {
      return {
        ok: false,
        code: 'INVALID_URI',
        message: 'Group URL must be https://knotport.com/g/<group-slug>[/<slug>].'
      }
    }
    const groupSlug = segments[1]!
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
    if (segments.length === 2) {
      return withOptionalToken({ kind: 'group_directory', groupSlug }, token)
    }
    const resourceSlug = segments[2]!
    if (!isValidResourceSlug(resourceSlug)) {
      return {
        ok: false,
        code: 'INVALID_RESOURCE_SLUG',
        message: `Invalid resource slug "${resourceSlug}".`
      }
    }
    return withOptionalToken({ kind: 'group_resource', groupSlug, resourceSlug }, token)
  }

  if (first === 'u') {
    if (segments.length < 3 || segments.length > 4) {
      return {
        ok: false,
        code: 'INVALID_URI',
        message: 'Account fallback URL must be https://knotport.com/u/<account_number>/<slug>.'
      }
    }
    const accountNumber = segments[1]!
    if (!isValidAccountNumber(accountNumber)) {
      return {
        ok: false,
        code: 'INVALID_ACCOUNT_NUMBER',
        message: `Invalid 9-digit account number "${accountNumber}".`
      }
    }
    if (segments.length === 4 && segments[2] === 'bots') {
      const botSlug = segments[3]!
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
    if (segments.length !== 3) {
      return { ok: false, code: 'INVALID_URI', message: 'Invalid account fallback URL path.' }
    }
    const resourceSlug = segments[2]!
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

  return { ok: false, code: 'INVALID_URI', message: 'Unsupported knotport.com resource URL path.' }
}
