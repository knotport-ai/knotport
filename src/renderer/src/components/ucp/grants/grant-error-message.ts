// What a terms or grant failure says in the window. The local app keeps the server's reason in the
// message, so a stale negotiation, paid terms, a stopped grant or an empty quota each read as such
// instead of the generic Network wording (where a 409 means a taken slug).
import type { Translate } from '@/i18n/use-translate'
import { formatKnotportNetworkError } from '../ucp-error-message'

export function termsChangedMessage(t: Translate): string {
  return t(
    'ucp.grants.errorChanged',
    'These terms changed while you were reading. Look at them again before you decide.'
  )
}

export function formatGrantError(error: unknown, t: Translate): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const has = (needle: string): boolean => raw.includes(needle)
  if (has('COMMERCIAL_SETTLEMENT_DISABLED')) {
    return t('ucp.grants.errorPaid', 'Paid terms are not available yet. Grants are free for now.')
  }
  if (has('OVERRIDE_BROADENS_TERMS')) {
    return t(
      'ucp.grants.errorBroadens',
      'An approval can only narrow the terms. Ask for a counter-offer to widen them.'
    )
  }
  if (has('(409)') || has('do not match their digest')) {
    return termsChangedMessage(t)
  }
  if (has('confirmed device')) {
    return t(
      'ucp.grants.errorDevice',
      'Approving needs this computer to be a confirmed device. Sign in again here, then approve.'
    )
  }
  if (has('(403)') || /\b(revoked|paused)\b/i.test(raw)) {
    return t(
      'ucp.grants.errorStopped',
      'This grant is revoked, paused or expired, or this account may not do this.'
    )
  }
  if (has('(429)') || has('quota')) {
    return t('ucp.grants.errorQuota', 'No requests left under this grant for now. Try later.')
  }
  if (has('does not support negotiated grants')) {
    return t(
      'ucp.grants.errorUnsupported',
      'This Knotport Network server does not support negotiated grants yet.'
    )
  }
  return formatKnotportNetworkError(error, 'checkout', t)
}
