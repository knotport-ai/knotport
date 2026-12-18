import { useTranslate } from '@/i18n/use-translate'
import { unreadMessageLabel } from '../../../../shared/notifications/unread-messages'

export function UnreadMessagePill({
  count,
  rail = false,
  person = false,
  label
}: {
  count: number
  rail?: boolean
  person?: boolean
  /** What the count is of, for assistive technology; unread messages unless said otherwise. */
  label?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const text = unreadMessageLabel(count)
  if (!text) {
    return null
  }
  return (
    <span
      role="img"
      data-person-unread-pill={person ? '' : undefined}
      data-unread-message-pill=""
      aria-label={
        label ??
        (count === 1
          ? t('people.chat.unreadOne', '1 unread message')
          : t('people.chat.unreadMany', '{{count}} unread messages', { count }))
      }
      className={`pointer-events-none inline-flex shrink-0 items-center justify-center rounded-full bg-[#202126] font-bold tabular-nums text-white dark:bg-[#f2f3f5] dark:text-[#16171a] ${rail ? 'absolute -top-1.5 -right-1 h-4 min-w-4 px-1 text-[11px]' : 'h-4.5 min-w-[23px] self-center px-1.5 text-xs'}`}
    >
      {text}
    </span>
  )
}
