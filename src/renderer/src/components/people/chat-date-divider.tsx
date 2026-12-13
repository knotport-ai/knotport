// Lightweight centered date divider (`Today`, `Yesterday`, or locale date) for chat transcripts.
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'

export function chatCalendarDayKey(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) {
    return ''
  }
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export function ChatDateDivider({
  iso,
  nowMs
}: {
  iso: string
  nowMs?: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const liveNow = useNow(60_000)
  const effectiveNow = nowMs ?? liveNow
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) {
    return null
  }
  const date = new Date(ms)
  const today = new Date(effectiveNow)
  const yesterday = new Date(effectiveNow - 86_400_000)

  const sameDay = (a: Date, b: Date): boolean =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()

  let label: string
  if (sameDay(date, today)) {
    label = t('people.chat.dateToday', 'Today')
  } else if (sameDay(date, yesterday)) {
    label = t('people.chat.dateYesterday', 'Yesterday')
  } else {
    label = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
    }).format(date)
  }

  return (
    <div
      role="separator"
      data-chat-date-divider=""
      className="my-4 flex items-center gap-3 first:mt-0.5"
    >
      <div className="h-px flex-1 bg-border/60" />
      <span className="shrink-0 text-2xs font-medium text-muted-foreground">{label}</span>
      <div className="h-px flex-1 bg-border/60" />
    </div>
  )
}
