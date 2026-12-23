import { getIntlLocale, translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function sessionCountLabel(
  sessions: number,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  return t('auto.components.stats.usage.overview.sections.sessionCount', '{{formatted}} sessions', {
    count: sessions,
    formatted: sessions.toLocaleString(intlLocale),
    defaultValue_one: '{{formatted}} session'
  })
}

export function activityCountLabel(
  count: number,
  unit: 'events' | 'turns',
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  if (unit === 'turns') {
    return t('auto.components.stats.usage.overview.sections.turnCount', '{{formatted}} turns', {
      count,
      formatted: count.toLocaleString(intlLocale),
      defaultValue_one: '{{formatted}} turn'
    })
  }
  return t('auto.components.stats.usage.overview.sections.eventCount', '{{formatted}} events', {
    count,
    formatted: count.toLocaleString(intlLocale),
    defaultValue_one: '{{formatted}} event'
  })
}
