// The short facts under an invite link: how often it was used and how long it still works.
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import type { Translate } from '@/i18n/use-translate'

export function inviteExpiryText(
  t: Translate,
  intlLocale: string,
  expiresAt: string | null
): string | null {
  return expiresAt
    ? t('invites.expires', 'Expires {{when}}', {
        when: formatUiRelativeTimeFromDate(expiresAt, '', intlLocale)
      })
    : null
}

export function inviteUsesText(t: Translate, used: number, limit: number | null): string {
  if (limit !== null) {
    return t('invites.usedOf', '{{used}} of {{limit}} uses', { used, limit })
  }
  return used === 0
    ? t('invites.unused', 'Not used yet')
    : t('invites.used', 'Used {{count}} times', {
        count: used,
        defaultValue_one: 'Used {{count}} time'
      })
}

/** The start of a link, enough to tell it from the others. */
export function inviteHintText(hint: string | null): string {
  return hint ? `${hint}…` : '…'
}
