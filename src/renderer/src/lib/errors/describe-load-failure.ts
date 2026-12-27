import type { Translate } from '@/i18n/use-translate'
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'
import type { EmptyStateKind } from '@/components/ui/EmptyState'
import {
  classifyLoadFailure,
  extractRawErrorText,
  type LoadFailureClass
} from './classify-load-failure'

export { classifyLoadFailure, type LoadFailureClass }

export type DescribedLoadFailure = {
  failureClass: LoadFailureClass
  kind: Extract<EmptyStateKind, 'failed' | 'no-access'>
  title: string
  description: string
  /** Redacted technical error text for the collapsible Details disclosure only. */
  details: string | null
}

function capitalizeSentenceStart(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    return value
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

/**
 * Ensures caller-supplied title or description overrides never carry raw error text or secrets
 * outside the collapsible Details disclosure.
 */
function curatedOverrideOrFallback(
  candidate: string | undefined,
  fallback: string,
  rawDetails: string | null
): string {
  const trimmed = candidate?.trim()
  if (!trimmed) {
    return fallback
  }
  if (redactSecretLike(trimmed) !== trimmed) {
    return fallback
  }
  if (rawDetails) {
    const normalizedRaw = rawDetails.trim()
    if (
      normalizedRaw.length > 0 &&
      (trimmed === normalizedRaw || (normalizedRaw.length >= 6 && trimmed.includes(normalizedRaw)))
    ) {
      return fallback
    }
  }
  return trimmed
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
    /** Custom curated title override (e.g. "Couldn’t start Knotport"). Must never carry raw error text. */
    title?: string
    /** Keeps `options.title` for non-load contexts (send, connect, start) across all failure classes. */
    preserveTitle?: boolean
    /** Custom curated description override (e.g. "Nothing was lost."). Must never carry raw error text. */
    genericDescription?: string
    /** Custom curated description when `failureClass === 'too-large'` (e.g. send contexts). */
    tooLargeDescription?: string
  }
): DescribedLoadFailure {
  const failureClass = classifyLoadFailure(error)
  const rawDetails = extractRawErrorText(error)
  const details = rawDetails ? redactSecretLike(rawDetails) : null

  const fallbackTitle = t('emptyState.failed.title', 'Couldn’t load {{thing}}', { thing })
  const defaultTitle = capitalizeSentenceStart(
    curatedOverrideOrFallback(options?.title, fallbackTitle, rawDetails)
  )
  const keepTitle = Boolean(options?.preserveTitle && options?.title)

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
    case 'rate-limited':
      return {
        failureClass,
        kind: 'failed',
        title: defaultTitle,
        description: t(
          'emptyState.failed.rateLimited',
          'Too many requests right now. Nothing was lost; try again in a moment.'
        ),
        details
      }
    case 'unauthenticated':
      return {
        failureClass,
        kind: 'no-access',
        title: keepTitle
          ? defaultTitle
          : capitalizeSentenceStart(
              t('emptyState.noAccess.signIn', 'Sign in to see {{thing}}', { thing })
            ),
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
        title: keepTitle
          ? defaultTitle
          : capitalizeSentenceStart(
              t('emptyState.noAccess.forbidden', 'You don’t have access to {{thing}}', { thing })
            ),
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
        title: keepTitle
          ? defaultTitle
          : capitalizeSentenceStart(
              t('emptyState.noAccess.tooLarge', '{{thing}} is too large to show', { thing })
            ),
        description: curatedOverrideOrFallback(
          options?.tooLargeDescription,
          t('emptyState.failed.tooLarge', 'It exceeds the size limit Knotport can display here.'),
          rawDetails
        ),
        details
      }
    case 'generic':
      return {
        failureClass,
        kind: 'failed',
        title: defaultTitle,
        description: curatedOverrideOrFallback(
          options?.genericDescription,
          t('emptyState.failed.generic', 'Nothing was lost; try again in a moment.'),
          rawDetails
        ),
        details
      }
  }
}
