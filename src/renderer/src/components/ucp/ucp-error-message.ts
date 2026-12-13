// Sanitizes Knotport Network / RPC errors so internal UCP names, RPC method identifiers,
// and raw transport/IPC messages are never exposed in user-facing UI.
import type { Translate } from '@/i18n/use-translate'

export type KnotportNetworkErrorContext =
  | 'discover'
  | 'publish'
  | 'update'
  | 'unpublish'
  | 'inspect'
  | 'checkout'
  | 'domain'
  | 'analytics'

function extractRawErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.trim()
  }
  if (typeof error === 'string') {
    return error.trim()
  }
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message.trim()
  }
  return ''
}

function getFallbackMessage(context: KnotportNetworkErrorContext, t: Translate): string {
  switch (context) {
    case 'discover':
      return t(
        'artifacts.discover.loadFailed',
        "Couldn't load Knotport Network right now. Please try again."
      )
    case 'publish':
      return t(
        'ucp.publish.publishFailed',
        "Couldn't publish to Knotport Network. Please try again."
      )
    case 'update':
      return t(
        'ucp.publish.updateFailed',
        "Couldn't save your changes on Knotport Network. Please try again."
      )
    case 'unpublish':
      return t(
        'artifacts.network.unpublishFailed',
        "Couldn't unpublish from Knotport Network. Please try again."
      )
    case 'inspect':
      return t(
        'ucp.inspector.loadFailed',
        "Couldn't load this Knotport Network resource. Please try again."
      )
    case 'checkout':
      return t(
        'ucp.activity.actionFailed',
        "Couldn't complete this Knotport Network action. Please try again."
      )
    case 'domain':
      return t(
        'ucp.domain.verifyFailed',
        "Couldn't check DNS records right now. Please try again in a moment."
      )
    case 'analytics':
      return t(
        'ucp.analytics.loadFailed',
        "Couldn't load access analytics right now. Please try again."
      )
  }
}

function hasHttpStatus(lower: string, code: number): boolean {
  return new RegExp(`(?:^|[\\s_:-])${code}(?=$|[\\s_:-])`).test(lower)
}

export function sanitizeKnotportNetworkError(
  error: unknown,
  context: KnotportNetworkErrorContext,
  t: Translate
): string {
  const raw = extractRawErrorMessage(error)
  if (!raw) {
    return getFallbackMessage(context, t)
  }

  const lower = raw.toLowerCase()

  if (
    lower.includes('sign in to knotport') ||
    lower.includes('not signed in') ||
    lower.includes('unauthorized') ||
    hasHttpStatus(lower, 401)
  ) {
    if (context === 'publish' && lower.includes('local network')) {
      return t(
        'ucp.errors.signInToPublishOutsideLan',
        'Sign in to Knotport to publish outside your local network.'
      )
    }
    return t('ucp.errors.signInRequired', 'Sign in to Knotport to continue.')
  }

  if (lower.includes('custom_domain_taken') || lower.includes('custom domain is already')) {
    return t(
      'ucp.errors.customDomainTaken',
      'This custom domain is already attached to another published resource.'
    )
  }

  if (
    lower.includes('already exists') ||
    lower.includes('slug_taken') ||
    lower.includes('slug already') ||
    hasHttpStatus(lower, 409)
  ) {
    return t(
      'ucp.errors.slugTaken',
      'This resource slug is already in use. Choose another slug and try again.'
    )
  }

  if (lower.includes('forbidden') || hasHttpStatus(lower, 403)) {
    return t(
      'ucp.errors.forbidden',
      "You don't have permission to access this Knotport Network resource."
    )
  }

  if (
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    hasHttpStatus(lower, 429)
  ) {
    return t('ucp.errors.rateLimited', 'Too many requests. Please wait a moment and try again.')
  }

  if (
    context === 'inspect' &&
    (lower.includes('not found') ||
      lower.includes('resource_not_found') ||
      hasHttpStatus(lower, 404))
  ) {
    return t('ucp.errors.notFound', 'This Knotport Network resource could not be found.')
  }

  if (
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed') ||
    lower.includes('networkerror') ||
    lower.includes('timed out') ||
    lower.includes('offline')
  ) {
    return t(
      'ucp.errors.networkUnavailable',
      "Couldn't reach Knotport Network right now. Check your connection and try again."
    )
  }

  return getFallbackMessage(context, t)
}

export function formatKnotportNetworkError(
  error: unknown,
  context: KnotportNetworkErrorContext,
  t: Translate
): string {
  console.warn(`[knotport-network:${context}]`, error)
  return sanitizeKnotportNetworkError(error, context, t)
}
