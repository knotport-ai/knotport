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
 * Shared load-failure copy map: produces a calm, localized title ("Couldn’t load <thing>") and
 * one-sentence description without exposing raw server, CLI, or exception strings. Raw text is
 * redacted and returned only in `details` for the collapsible Details disclosure.
 */
export function describeLoadFailure(
  error: unknown,
  thing: string,
  t: Translate,
  options?: {
    /** Custom title override (e.g. "Couldn’t start Knotport"). */
    title?: string
    /** Keeps `options.title` for non-load contexts (send, connect, start) across all failure classes. */
    preserveTitle?: boolean
    /** Custom generic description override (e.g. "Nothing was lost."). */
    genericDescription?: string
    /** Custom description when `failureClass === 'too-large'` (e.g. send contexts). */
    tooLargeDescription?: string
  }
): DescribedLoadFailure {
  const failureClass = classifyLoadFailure(error)
  const rawDetails = extractRawErrorText(error)
  const details = rawDetails ? redactSecretLike(rawDetails) : null

  const defaultTitle =
    options?.title ?? t('emptyState.failed.title', 'Couldn’t load {{thing}}', { thing })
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
          : t('emptyState.noAccess.signIn', 'Sign in to see {{thing}}', { thing }),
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
          : t('emptyState.noAccess.forbidden', 'You don’t have access to {{thing}}', { thing }),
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
          : t('emptyState.noAccess.tooLarge', '{{thing}} is too large to show', {
              thing: capitalizeSentenceStart(thing)
            }),
        description:
          options?.tooLargeDescription ??
          t('emptyState.failed.tooLarge', 'It exceeds the size limit Knotport can display here.'),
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
