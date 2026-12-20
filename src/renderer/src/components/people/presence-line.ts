// A person's presence in words, as a messaging app writes it: online, or when they were last seen,
// relative for the last few hours and by the clock after that.
import type { Translate } from '@/i18n/use-translate'
import type { Presence } from './people-view-model'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const RELATIVE_LIMIT_MS = 6 * HOUR_MS

function dayNumber(time: number): number {
  const date = new Date(time)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / (24 * HOUR_MS)
}

/** Null while presence is unknown, so the caller can say nothing. */
export function presenceLine(
  presence: Presence,
  now: number,
  locale: string,
  t: Translate
): { text: string; online: boolean } | null {
  if (presence.kind === 'unknown') {
    return null
  }
  if (presence.kind === 'online') {
    return { text: t('people.presence.online', 'Online'), online: true }
  }
  const seen = presence.lastSeenAt
  const text = ((): string => {
    if (seen === null) {
      return t('people.presence.lastSeenRecently', 'Last seen recently')
    }
    const elapsed = now - seen
    if (elapsed < MINUTE_MS) {
      return t('people.presence.lastSeenJustNow', 'Last seen just now')
    }
    if (elapsed < RELATIVE_LIMIT_MS) {
      const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'always' })
      const when =
        elapsed < HOUR_MS
          ? relative.format(-Math.floor(elapsed / MINUTE_MS), 'minute')
          : relative.format(-Math.floor(elapsed / HOUR_MS), 'hour')
      return t('people.presence.lastSeenAgo', 'Last seen {{when}}', { when })
    }
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(
      seen
    )
    const days = dayNumber(now) - dayNumber(seen)
    if (days <= 0) {
      return t('people.presence.lastSeenToday', 'Last seen today at {{time}}', { time })
    }
    if (days === 1) {
      return t('people.presence.lastSeenYesterday', 'Last seen yesterday at {{time}}', { time })
    }
    const sameYear = new Date(seen).getFullYear() === new Date(now).getFullYear()
    const date = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      ...(sameYear ? {} : { year: 'numeric' })
    }).format(seen)
    return t('people.presence.lastSeenOn', 'Last seen {{date}}', { date })
  })()
  return { text, online: false }
}

/** Calm secondary offline status line (`Offline · Last seen ...`) for chat headers and details. */
export function offlinePresenceLine(
  presence: Presence,
  now: number,
  locale: string,
  t: Translate
): string | null {
  if (presence.kind !== 'offline') {
    return null
  }
  const line = presenceLine(presence, now, locale, t)
  if (!line) {
    return t('people.presence.offline', 'Offline')
  }
  return t('people.presence.offlineLastSeen', 'Offline · {{lastSeen}}', { lastSeen: line.text })
}
