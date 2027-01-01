import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'
import type { AttentionCategory } from '../../../../../shared/attention/attention-settings'
import type { AttentionView } from '../../../../../shared/attention/attention-view'
import {
  isColdStart,
  RHYTHM_LIMITS,
  type HourSpan,
  type SleepReading
} from '../../../../../shared/attention/rhythm-profile'

const MINUTE_MS = 60_000
// A time of day is counted from midnight, so it is written as one of the first day in UTC.
const TIME_OF_DAY = {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'UTC'
} satisfies Intl.DateTimeFormatOptions
const CLOCK = { hour: 'numeric', minute: '2-digit' } satisfies Intl.DateTimeFormatOptions
const DAY = { dateStyle: 'long' } satisfies Intl.DateTimeFormatOptions

export function clockLabel(at: number, locale: string): string {
  return uiDateTimeFormat(CLOCK, locale).format(at)
}

/** "12:40 AM to 8:10 AM", from minutes after midnight; the start may lie before it. */
function spanLabel(from: number, to: number, locale: string, t: Translate): string {
  const time = uiDateTimeFormat(TIME_OF_DAY, locale)
  return t('settings.rhythm.span', '{{from}} to {{to}}', {
    from: time.format(from * MINUTE_MS),
    to: time.format(to * MINUTE_MS)
  })
}

export function hoursLabel(span: HourSpan | null, locale: string, t: Translate): string {
  return span ? spanLabel(span.from * 60, span.to * 60, locale, t) : unknownLabel(t)
}

function unknownLabel(t: Translate): string {
  return t('settings.rhythm.unknown', 'Not known yet')
}

export function sleepLabel({ window }: SleepReading, locale: string, t: Translate): string {
  return window ? spanLabel(window.from, window.to, locale, t) : unknownLabel(t)
}

/** What a night was read from, and why it holds nothing yet when it doesn't. */
export function sleepEvidence({ window, confidence }: SleepReading, t: Translate): string {
  if (!window) {
    return t('settings.rhythm.noNights', 'No night here was clear enough to read.')
  }
  if (confidence !== 'high') {
    return t(
      'settings.rhythm.fewNights',
      'From {{count}} nights so far. No alert waits for it until there are more, and they agree.',
      {
        count: window.nights,
        defaultValue_one:
          'From {{count}} night so far. No alert waits for it until there are more, and they agree.'
      }
    )
  }
  return t(
    'settings.rhythm.nights',
    'From {{nights}} nights, usually within {{minutes}} minutes of each other.',
    { nights: window.nights, minutes: Math.max(5, Math.round(window.spread)) }
  )
}

/** What all of it was learned from. */
export function learnedFrom(
  { profile, learnedSince }: Pick<AttentionView, 'profile' | 'learnedSince'>,
  locale: string,
  t: Translate
): string {
  const days = profile?.activeDays ?? 0
  if (isColdStart(profile)) {
    return t(
      'settings.rhythm.coldStart',
      'It needs {{needed}} days with activity here and has {{days}} so far. Until then every alert arrives as usual.',
      { needed: RHYTHM_LIMITS.coldStartDays, days }
    )
  }
  const parts = [
    learnedSince === null
      ? t('settings.rhythm.learnedFrom', 'From {{days}} days with activity on this computer.', {
          days
        })
      : t(
          'settings.rhythm.learnedSince',
          'From {{days}} days with activity on this computer since {{date}}.',
          { days, date: uiDateTimeFormat(DAY, locale).format(learnedSince) }
        )
  ]
  if (profile?.zoneShifted) {
    parts.push(
      t(
        'settings.rhythm.zoneShifted',
        'Your time zone changed, so your nights hold nothing back until it has seen more of them here.'
      )
    )
  }
  return parts.join(' ')
}

/** What holding would have changed, or did, over the last days. */
export function previewLine(
  { profile, preview }: Pick<AttentionView, 'profile' | 'preview'>,
  t: Translate
): string {
  if (preview.alerts === 0) {
    return t('settings.rhythm.previewNone', 'No alerts in the last {{days}} days.', {
      days: preview.days
    })
  }
  if (isColdStart(profile)) {
    return t(
      'settings.rhythm.previewEarly',
      'Nothing yet. Too little is known of your nights to hold any of the {{alerts}} alerts of the last {{days}} days.',
      { alerts: preview.alerts, days: preview.days }
    )
  }
  return t(
    'settings.rhythm.preview',
    '{{asleep}} of {{alerts}} alerts in the last {{days}} days came during your nights. {{held}} could wait until you were back.',
    {
      asleep: preview.asleep,
      alerts: preview.alerts,
      days: preview.days,
      held: preview.held
    }
  )
}

export function categoryLabel(category: AttentionCategory, t: Translate): string {
  switch (category) {
    case 'questions':
      return t('settings.rhythm.category.questions', 'Questions from agents')
    case 'approvals':
      return t('settings.rhythm.category.approvals', 'Requests for approval')
    case 'people':
      return t('settings.rhythm.category.people', 'Messages from people')
    case 'briefings':
      return t('settings.rhythm.category.briefings', 'Briefings and urgent finds')
    case 'problems':
      return t('settings.rhythm.category.problems', 'Work that failed')
    case 'updates':
      return t('settings.rhythm.category.updates', 'Finished work and other news')
  }
}
