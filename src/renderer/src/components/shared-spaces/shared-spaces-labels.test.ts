import { afterEach, expect, it, vi } from 'vitest'
import { getIntlLocale } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { activityTime, expiryLabel, expiryShortLabel } from './shared-spaces-labels'

vi.mock('@/i18n/i18n', () => ({ getIntlLocale: vi.fn() }))

const expiryTime: Translate = (_key, fallback, options) => String(options?.when ?? fallback)

afterEach(() => {
  vi.useRealTimers()
})

it('formats activity and expiry in the selected language after a language switch', () => {
  vi.useFakeTimers()
  const today = new Date(2026, 5, 10, 16, 30)
  const tomorrow = new Date(2026, 5, 11, 9, 45)
  vi.setSystemTime(today)
  for (const locale of ['en-US', 'de-DE']) {
    vi.mocked(getIntlLocale).mockReturnValue(locale)
    const date = { month: 'short', day: 'numeric' } as const
    const time = { hour: 'numeric', minute: '2-digit' } as const
    const day = new Intl.DateTimeFormat(locale, date).format(tomorrow)
    expect(activityTime(today.toISOString())).toBe(
      new Intl.DateTimeFormat(locale, time).format(today)
    )
    expect(activityTime(tomorrow.toISOString())).toBe(day)
    expect(expiryShortLabel(tomorrow.toISOString(), expiryTime)).toBe(day)
    expect(expiryLabel(tomorrow.toISOString(), expiryTime)).toBe(
      new Intl.DateTimeFormat(locale, { ...date, ...time }).format(tomorrow)
    )
  }
})
