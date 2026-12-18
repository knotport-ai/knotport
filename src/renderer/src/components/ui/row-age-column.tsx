// A list row's compact age ("now", "9m", "1h", "12d") in a right-aligned column at least as wide as
// the widest everyday age in the UI language, with an optional unread dot in its own slot just
// before it. Every row then ends its age on one edge, keeps its dot on one axis whatever the age's
// width and whether the row is read, and truncates its title at one edge.
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const MINUTE_MS = 60_000

/** "now" and the widest minutes, hours and days below three digits; tabular digits make every
 *  other value of a unit as wide as these. */
const SIZER_AGES_MS = [0, 59 * MINUTE_MS, 23 * 60 * MINUTE_MS, 99 * 24 * 60 * MINUTE_MS]

const sizerTextByLocale = new Map<string, string>()

/** The everyday ages in the locale, one per line, which size the column without being drawn. */
export function rowAgeSizerText(intlLocale: string): string {
  let text = sizerTextByLocale.get(intlLocale)
  if (text === undefined) {
    text = SIZER_AGES_MS.map((age) => formatUiShortTimeAgo(0, intlLocale, age)).join('\n')
    sizerTextByLocale.set(intlLocale, text)
  }
  return text
}

/** The age stacks under an invisible, zero-height `::before` holding the sizer text, so the column
 *  takes the wider of the two and right-aligns the age without adding text to the row. The sizer
 *  keeps the regular size in a compact row too, so a list mixing both keeps one dot axis. */
const AGE_CLASS =
  'flex shrink-0 flex-col items-end whitespace-nowrap tabular-nums text-muted-foreground before:invisible before:h-0 before:overflow-hidden before:whitespace-pre before:text-xs before:content-[attr(data-row-age-sizer)]'

export function RowAgeColumn({
  children,
  unread,
  unreadLabel,
  compact = false,
  className,
  ageClassName
}: {
  /** The age, or a wider stand-in such as a snooze's wake time, which grows the column. */
  children: React.ReactNode
  /** Reserves the dot's slot, drawn while true; left out, the column has no slot. */
  unread?: boolean
  /** Announces a drawn dot; without it the dot is decorative. */
  unreadLabel?: string
  /** The smaller age of a compact list. */
  compact?: boolean
  /** Visibility rules for the whole column, such as hiding it in a narrow container. */
  className?: string
  /** Visibility rules for the age alone, leaving the dot in place. */
  ageClassName?: string
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const announced = unread === true && unreadLabel !== undefined
  return (
    <span data-row-age-column="" className={cn('flex shrink-0 items-center gap-2', className)}>
      {unread === undefined ? null : (
        <span
          data-row-age-dot={unread ? 'unread' : 'read'}
          role={announced ? 'img' : undefined}
          aria-label={announced ? unreadLabel : undefined}
          aria-hidden={announced ? undefined : true}
          className={cn('size-1.5 shrink-0 rounded-full', unread && 'bg-foreground')}
        />
      )}
      <span
        data-row-age=""
        data-row-age-sizer={rowAgeSizerText(intlLocale)}
        className={cn(AGE_CLASS, compact ? 'text-2xs' : 'text-xs', ageClassName)}
      >
        {children}
      </span>
    </span>
  )
}
