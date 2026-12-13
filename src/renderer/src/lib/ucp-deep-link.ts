// `knotport://` UCP resource deep-link parser and external store for opening the
// UcpResourceInspectorDialog from OS deep links, chat links, or manual navigation.
import { useSyncExternalStore } from 'react'
import {
  formatUcpAddress,
  parseUcpAddress,
  type FormattedUcpAddresses,
  type ParsedUcpAddress,
  type UcpAddressParseErrorCode
} from '../../../shared/ucp/ucp-address'

export type UcpDeepLinkTarget = {
  rawUrl: string
  address: ParsedUcpAddress
  formatted: FormattedUcpAddresses
  token?: string
}

export type UcpDeepLinkParseResult =
  | { ok: true; target: UcpDeepLinkTarget }
  | { ok: false; code: UcpAddressParseErrorCode; message: string }

export type UcpInspectorRequest = {
  target: UcpDeepLinkTarget
  key: number
}

let activeRequest: UcpInspectorRequest | null = null
let openCounter = 0
const listeners = new Set<() => void>()

function emitChange(next: UcpInspectorRequest | null): void {
  activeRequest = next
  for (const listener of listeners) {
    listener()
  }
}

/** Parses a `knotport://` or canonical `https://knotport.com/...` UCP resource URI. */
export function parseUcpDeepLink(rawUrl: string): UcpDeepLinkParseResult {
  const parsed = parseUcpAddress(rawUrl)
  if (!parsed.ok) {
    return parsed
  }
  const formatted = formatUcpAddress(parsed.address)
  return {
    ok: true,
    target: {
      rawUrl: rawUrl.trim(),
      address: parsed.address,
      formatted,
      ...(parsed.address.token ? { token: parsed.address.token } : {})
    }
  }
}

/** Returns true if a URL is a valid UCP resource or directory deep link. */
export function isUcpDeepLink(rawUrl: string): boolean {
  return parseUcpDeepLink(rawUrl).ok
}

/** Parses and dispatches a UCP deep link to open the Resource Inspector dialog. */
export function dispatchUcpDeepLink(rawUrl: string): UcpDeepLinkParseResult {
  const parsed = parseUcpDeepLink(rawUrl)
  if (!parsed.ok) {
    return parsed
  }
  openCounter += 1
  emitChange({ target: parsed.target, key: openCounter })
  return parsed
}

/** Closes the active Resource Inspector dialog. */
export function closeUcpDeepLink(): void {
  emitChange(null)
}

/** Reads the current Resource Inspector request synchronously (useful for tests). */
export function getActiveUcpDeepLinkRequest(): UcpInspectorRequest | null {
  return activeRequest
}

export function useUcpDeepLinkRequest(): UcpInspectorRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => activeRequest
  )
}
