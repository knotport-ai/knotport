import type { Translate } from '@/i18n/use-translate'
import { collaborationErrorCode } from '@/components/shared-spaces/shared-spaces-errors'
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'
import type { EmptyStateKind } from '@/components/ui/EmptyState'

export type LoadFailureClass =
  | 'unreachable'
  | 'timeout'
  | 'unauthenticated'
  | 'forbidden'
  | 'not-found'
  | 'too-large'
  | 'generic'

export type DescribedLoadFailure = {
  failureClass: LoadFailureClass
  kind: Extract<EmptyStateKind, 'failed' | 'no-access'>
  title: string
  description: string
  /** Redacted raw technical detail, strictly for the collapsible Details disclosure. */
  details: string | null
}

function extractStringProp(obj: object, key: string): string | null {
  if (!(key in obj)) {
    return null
  }
  const value: unknown = Reflect.get(obj, key)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  return null
}

function extractRawErrorText(error: unknown): string | null {
  if (typeof error === 'string') {
    const trimmed = error.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (error && typeof error === 'object') {
    return (
      extractStringProp(error, 'message') ??
      extractStringProp(error, 'error') ??
      extractStringProp(error, 'code')
    )
  }
  return null
}

function extractErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') {
    return null
  }
  const direct = extractStringProp(error, 'code') ?? extractStringProp(error, 'errorCode')
  if (direct) {
    return direct
  }
  if ('cause' in error) {
    const cause: unknown = Reflect.get(error, 'cause')
    if (cause && typeof cause === 'object') {
      return extractStringProp(cause, 'code') ?? extractStringProp(cause, 'errorCode')
    }
  }
  return null
}

function extractStatusCode(error: unknown): number | null {
  if (!error || typeof error !== 'object') {
    return null
  }
  for (const key of ['status', 'statusCode']) {
    if (key in error) {
      const value: unknown = Reflect.get(error, key)
      if (typeof value === 'number') {
        return value
      }
    }
  }
  return null
}

const STRUCTURED_CODE_MAP: Readonly<Record<string, LoadFailureClass>> = {
  // Transport / POSIX / runtime connectivity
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
  RATE_LIMITED: 'unreachable',
  // Private mode & webhook structured codes
  RUNTIME_UNAVAILABLE: 'unreachable',
  HOST_OFFLINE: 'unreachable',
  WEBHOOKS_UNAVAILABLE: 'unreachable',
  CLOUD_UNAVAILABLE: 'unreachable',
  // Timeouts
  ETIMEDOUT: 'timeout',
  ESOCKETTIMEDOUT: 'timeout',
  DEADLINE_EXCEEDED: 'timeout',
  TIMEOUT: 'timeout',
  // Auth / permissions
  NOT_SIGNED_IN: 'unauthenticated',
  SIGNED_OUT: 'unauthenticated',
  UNAUTHENTICATED: 'unauthenticated',
  UNAUTHORIZED: 'unauthenticated',
  AUTH_REQUIRED: 'unauthenticated',
  FORBIDDEN: 'forbidden',
  PERMISSION_DENIED: 'forbidden',
  EACCES: 'forbidden',
  EPERM: 'forbidden',
  // Missing / expired
  NOT_FOUND: 'not-found',
  EXPIRED: 'not-found',
  ENOENT: 'not-found',
  WEBHOOK_NOT_FOUND: 'not-found',
  // Size limits
  TOO_LARGE: 'too-large',
  PAYLOAD_TOO_LARGE: 'too-large'
}

/**
 * Classifies an unknown runtime, IPC, CLI, or HTTP load error into one of the seven shared
 * load-failure classes. Structured codes and HTTP status codes take precedence; loose keyword and
 * bare-digit message heuristics are intentionally avoided so unrecognised errors fall back cleanly
 * to `generic`.
 */
export function classifyLoadFailure(error: unknown): LoadFailureClass {
  // 1. Structured error code on the error object (PrivateModeRpcError, Node POSIX, webhooks, RPC)
  const rawCode = extractErrorCode(error)
  if (rawCode) {
    const mapped = STRUCTURED_CODE_MAP[rawCode.toUpperCase()]
    if (mapped) {
      return mapped
    }
  }

  // 2. HTTP status code
  const status = extractStatusCode(error)
  if (status === 401) {
    return 'unauthenticated'
  }
  if (status === 403) {
    return 'forbidden'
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
  if (status === 502 || status === 503) {
    return 'unreachable'
  }

  // 3. Collaboration error codes (structured code / status / explicit transport failures)
  const collab = collaborationErrorCode(error)
  if (collab) {
    const mapped = STRUCTURED_CODE_MAP[collab]
    if (mapped) {
      return mapped
    }
  }

  // 4. Narrow, unambiguous transport/POSIX tokens for IPC-serialized error strings
  const raw = extractRawErrorText(error) ?? ''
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
  if (/\bENOENT\b/.test(raw)) {
    return 'not-found'
  }
  if (/\bgh auth login\b/i.test(raw)) {
    return 'unauthenticated'
  }

  return 'generic'
}

/**
 * Shared load-failure copy map: produces a calm, localized title ("Couldn’t load <thing>") and
 * one-sentence description without exposing raw server, CLI, or exception strings. Raw text is
 * redacted and returned only in `details` for the collapsible Details disclosure.
 */
export function describeLoadFailure(
  error: unknown,
  thing: string,
  t: Translate,
  options?: {
    /** Custom title override for `failed` states (e.g. "Couldn’t start Knotport"). No-access titles still name `thing`. */
    title?: string
    /** Custom generic description override (e.g. "Nothing was lost."). */
    genericDescription?: string
  }
): DescribedLoadFailure {
  const failureClass = classifyLoadFailure(error)
  const rawDetails = extractRawErrorText(error)
  const details = rawDetails ? redactSecretLike(rawDetails) : null

  const defaultTitle =
    options?.title ?? t('emptyState.failed.title', 'Couldn’t load {{thing}}', { thing })

  switch (failureClass) {
    case 'unreachable':
      return {
        failureClass,
        kind: 'failed',
        title: defaultTitle,
        description: t(
          'emptyState.failed.unreachable',
          'Check your connection and try again. Nothing was lost.'
        ),
        details
      }
    case 'timeout':
      return {
        failureClass,
        kind: 'failed',
        title: defaultTitle,
        description: t(
          'emptyState.failed.timeout',
          'The request took too long to answer. Nothing was lost; try again in a moment.'
        ),
        details
      }
    case 'unauthenticated':
      return {
        failureClass,
        kind: 'no-access',
        title: t('emptyState.noAccess.signIn', 'Sign in to see {{thing}}', { thing }),
        description: t(
          'emptyState.failed.unauthenticated',
          'Sign in again to continue. Nothing was lost.'
        ),
        details
      }
    case 'forbidden':
      return {
        failureClass,
        kind: 'no-access',
        title: t('emptyState.noAccess.forbidden', 'You don’t have access to {{thing}}', { thing }),
        description: t(
          'emptyState.failed.forbidden',
          'Check your account permissions and try again.'
        ),
        details
      }
    case 'not-found':
      return {
        failureClass,
        kind: 'failed',
        title: defaultTitle,
        description: t(
          'emptyState.failed.notFound',
          'It may have been moved or removed. Nothing was lost.'
        ),
        details
      }
    case 'too-large':
      return {
        failureClass,
        kind: 'no-access',
        title: t('emptyState.noAccess.tooLarge', '{{thing}} is too large to show', { thing }),
        description: t(
          'emptyState.failed.tooLarge',
          'It exceeds the size limit Knotport can display here.'
        ),
        details
      }
    case 'generic':
      return {
        failureClass,
        kind: 'failed',
        title: defaultTitle,
        description:
          options?.genericDescription ??
          t('emptyState.failed.generic', 'Nothing was lost; try again in a moment.'),
        details
      }
  }
}
