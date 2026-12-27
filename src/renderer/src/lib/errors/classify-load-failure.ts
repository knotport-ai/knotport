import { collaborationErrorCode } from '@/components/shared-spaces/shared-spaces-errors'

export type LoadFailureClass =
  | 'unreachable'
  | 'timeout'
  | 'rate-limited'
  | 'unauthenticated'
  | 'forbidden'
  | 'not-found'
  | 'too-large'
  | 'generic'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function extractRawErrorText(error: unknown): string | null {
  if (error == null) {
    return null
  }
  if (typeof error === 'string') {
    const trimmed = error.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim()
    return trimmed.length > 0 ? trimmed : error.name
  }
  if (isRecord(error)) {
    for (const field of [error.message, error.error, error.stderr]) {
      if (typeof field === 'string' && field.trim().length > 0) {
        return field.trim()
      }
    }
    try {
      const serialized = JSON.stringify(error)
      return serialized && serialized !== '{}' ? serialized : null
    } catch {
      return null
    }
  }
  return String(error)
}

function extractErrorCode(error: unknown): string | null {
  if (!isRecord(error)) {
    return null
  }
  const cause = isRecord(error.cause) ? error.cause : null
  for (const raw of [error.code, error.errorCode, cause?.code, cause?.errorCode]) {
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim()
    }
  }
  return null
}

function readHeader(headers: unknown, name: string): string | null {
  if (!headers) {
    return null
  }
  if (typeof headers === 'object' && 'get' in headers && typeof headers.get === 'function') {
    const value: unknown = headers.get(name)
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
  }
  if (!isRecord(headers)) {
    return null
  }
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower) {
      continue
    }
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value)
    }
  }
  return null
}

function hasStructuredRateLimitHeader(error: unknown): boolean {
  if (!isRecord(error)) {
    return false
  }
  const response = isRecord(error.response) ? error.response : null
  const cause = isRecord(error.cause) ? error.cause : null
  for (const headers of [error.headers, response?.headers, cause?.headers]) {
    if (readHeader(headers, 'x-ratelimit-remaining') === '0') {
      return true
    }
    if (readHeader(headers, 'retry-after') !== null) {
      return true
    }
  }
  return false
}

function extractStatusCode(error: unknown): number | null {
  if (!isRecord(error)) {
    return null
  }
  const response = isRecord(error.response) ? error.response : null
  const cause = isRecord(error.cause) ? error.cause : null
  for (const value of [
    error.status,
    error.statusCode,
    response?.status,
    cause?.status,
    cause?.statusCode
  ]) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
  }
  return null
}

function isSpawnCommandMissingError(error: unknown, rawText: string): boolean {
  if (isRecord(error)) {
    const cause = isRecord(error.cause) ? error.cause : null
    for (const syscall of [error.syscall, cause?.syscall]) {
      if (typeof syscall === 'string' && /^spawn\b/i.test(syscall)) {
        return true
      }
    }
  }
  return /\b(?:spawn|execFile)\b[^\n]*\bENOENT\b|\bENOENT\b[^\n]*\b(?:spawn|command not found)\b/i.test(
    rawText
  )
}

const STRUCTURED_CODE_MAP: Readonly<Record<string, LoadFailureClass>> = {
  ECONNREFUSED: 'unreachable',
  ECONNRESET: 'unreachable',
  ENOTFOUND: 'unreachable',
  EAI_AGAIN: 'unreachable',
  EHOSTUNREACH: 'unreachable',
  ENETUNREACH: 'unreachable',
  EPIPE: 'unreachable',
  ERR_NETWORK: 'unreachable',
  NETWORK_ERROR: 'unreachable',
  OFFLINE: 'unreachable',
  UNAVAILABLE: 'unreachable',
  RATE_LIMITED: 'rate-limited',
  RUNTIME_UNAVAILABLE: 'unreachable',
  HOST_OFFLINE: 'unreachable',
  WEBHOOKS_UNAVAILABLE: 'unreachable',
  CLOUD_UNAVAILABLE: 'unreachable',
  ETIMEDOUT: 'timeout',
  ESOCKETTIMEDOUT: 'timeout',
  DEADLINE_EXCEEDED: 'timeout',
  TIMEOUT: 'timeout',
  NOT_SIGNED_IN: 'unauthenticated',
  SIGNED_OUT: 'unauthenticated',
  UNAUTHENTICATED: 'unauthenticated',
  UNAUTHORIZED: 'unauthenticated',
  AUTH_REQUIRED: 'unauthenticated',
  FORBIDDEN: 'forbidden',
  PERMISSION_DENIED: 'forbidden',
  EACCES: 'forbidden',
  EPERM: 'forbidden',
  NOT_FOUND: 'not-found',
  EXPIRED: 'not-found',
  ENOENT: 'not-found',
  WEBHOOK_NOT_FOUND: 'not-found',
  TOO_LARGE: 'too-large',
  PAYLOAD_TOO_LARGE: 'too-large'
}

/**
 * Classifies an unknown runtime, IPC, CLI, or HTTP load error into one of the shared
 * load-failure classes. Structured codes and HTTP status codes take precedence; loose keyword and
 * bare-digit message heuristics are intentionally avoided so unrecognised errors fall back cleanly
 * to `generic`.
 */
export function classifyLoadFailure(error: unknown): LoadFailureClass {
  const raw = extractRawErrorText(error) ?? ''

  const rawCode = extractErrorCode(error)
  if (rawCode) {
    const normalizedCode = rawCode.toUpperCase()
    if (normalizedCode === 'ENOENT' && isSpawnCommandMissingError(error, raw)) {
      return 'generic'
    }
    const mapped = STRUCTURED_CODE_MAP[normalizedCode]
    if (mapped) {
      return mapped
    }
  }

  const status = extractStatusCode(error)
  if (status === 401) {
    return 'unauthenticated'
  }
  if (status === 403) {
    return hasStructuredRateLimitHeader(error) ? 'rate-limited' : 'forbidden'
  }
  if (status === 404 || status === 410) {
    return 'not-found'
  }
  if (status === 408 || status === 504) {
    return 'timeout'
  }
  if (status === 413) {
    return 'too-large'
  }
  if (status === 429) {
    return 'rate-limited'
  }
  if (status !== null && status >= 500) {
    return 'generic'
  }

  const collab = collaborationErrorCode(error)
  if (collab) {
    const mapped = STRUCTURED_CODE_MAP[collab]
    if (mapped) {
      return mapped
    }
  }

  if (/\b(?:ETIMEDOUT|ESOCKETTIMEDOUT)\b|\brequest timed out\b|\bdeadline exceeded\b/i.test(raw)) {
    return 'timeout'
  }
  if (
    /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)\b|\bcould not resolve host\b|\bremote knotport runtime is not connected\b|\bfetch failed\b/i.test(
      raw
    )
  ) {
    return 'unreachable'
  }
  if (/\b(?:EACCES|EPERM)\b/.test(raw)) {
    return 'forbidden'
  }
  if (/\bENOENT\b/.test(raw) && !isSpawnCommandMissingError(error, raw)) {
    return 'not-found'
  }
  if (/\bgh auth login\b/i.test(raw)) {
    return 'unauthenticated'
  }

  return 'generic'
}
