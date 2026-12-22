import type { Translate } from '@/i18n/use-translate'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function timeAgo(at: number, t: Translate): string {
  const age = Math.max(0, Date.now() - at)
  if (age < MINUTE) {
    return t('settings.connections.time.justNow', 'Just now')
  }
  if (age < HOUR) {
    return t('settings.connections.time.minutesAgo', '{{count}} min ago', {
      count: Math.floor(age / MINUTE)
    })
  }
  if (age >= DAY) {
    return t('settings.connections.time.daysAgo', '{{count}} d ago', {
      count: Math.floor(age / DAY)
    })
  }
  return t('settings.connections.time.hoursAgo', '{{count}} h ago', {
    count: Math.floor(age / HOUR)
  })
}
