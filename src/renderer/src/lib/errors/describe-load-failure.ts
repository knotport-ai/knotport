import type { Translate } from '@/i18n/use-translate'
import { collaborationErrorCode } from '@/components/shared-spaces/shared-spaces-errors'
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
  /** Raw technical text for the collapsible Details disclosure; never shown directly on screen. */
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

/**
 * Classifies an unknown runtime, IPC, CLI, or HTTP load error into one of the seven shared
 * load-failure classes, reusing the existing collaboration error classifier where applicable.
 */
export function classifyLoadFailure(error: unknown): LoadFailureClass {
  const collab = collaborationErrorCode(error)
  if (collab === 'OFFLINE') {
    return 'unreachable'
  }
  if (collab === 'FORBIDDEN') {
    return 'forbidden'
  }
  if (collab === 'NOT_FOUND') {
    return 'not-found'
  }
  if (collab === 'TOO_LARGE') {
    return 'too-large'
  }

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

  const raw = extractRawErrorText(error) ?? ''
  if (/timed?\s*out|ETIMEDOUT|timeout|deadline exceeded|abort(ed)?/i.test(raw)) {
    return 'timeout'
  }
  if (
    /not signed in|sign in|unauthenticated|unauthorized|401|auth.*required|token.*expired|session.*expired|gh auth login/i.test(
      raw
    )
  ) {
    return 'unauthenticated'
  }
  if (/forbidden|permission denied|access denied|EACCES|EPERM|403/i.test(raw)) {
    return 'forbidden'
  }
  if (
    /too large|payload too large|maxBuffer|exceeds.*size|413|file is larger than/i.test(raw)
  ) {
    return 'too-large'
  }
  if (
    /not found|does not exist|could not resolve|404|ENOENT/i.test(raw) &&
    !/spawn|command|executable|binary/i.test(raw)
  ) {
    return 'not-found'
  }
  if (
    /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|fetch failed|network|offline|unreachable|502|503|bad gateway|service unavailable/i.test(
      raw
    )
  ) {
    return 'unreachable'
  }

  return 'generic'
}

/**
 * Shared load-failure copy map: produces a calm, localized title ("Couldn’t load <thing>") and
 * one-sentence description without exposing raw server, CLI, or exception strings. Raw text is
 * returned only in `details` for the collapsible Details disclosure.
 */
export function describeLoadFailure(
  error: unknown,
  thing: string,
  t: Translate,
  options?: {
    /** Custom title override when a place has a more specific approved title (e.g. "Couldn’t start Code review"). */
    title?: string
    /** Custom generic description override (e.g. "Nothing was lost."). */
    genericDescription?: string
  }
): DescribedLoadFailure {
  const failureClass = classifyLoadFailure(error)
  const details = extractRawErrorText(error)

  const defaultTitle =
    options?.title ??
    t('emptyState.failed.title', 'Couldn’t load {{thing}}', { thing })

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
        title: options?.title ?? t('emptyState.noAccess.signIn', 'Sign in to see {{thing}}', { thing }),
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
        title:
          options?.title ??
          t('emptyState.noAccess.forbidden', 'You don’t have access to {{thing}}', { thing }),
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
        title:
          options?.title ??
          t('emptyState.noAccess.tooLarge', '{{thing}} is too large to show', { thing }),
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
