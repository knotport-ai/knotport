import { cn } from '@/lib/class-names'
import { formatBotItemNumber } from '../../../../../shared/bots/bot-items'

/** An item's muted `#35` before a row's title, as wide as the Items list's widest number (`--bot-item-number-chars`). */
export function BotItemNumberColumn({
  number,
  compact = false
}: {
  number: number
  compact?: boolean
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'min-w-[calc(var(--bot-item-number-chars,3)*1ch+0.375rem)] shrink-0 pr-1.5 leading-5 tabular-nums text-muted-foreground',
        compact ? 'text-2xs' : 'text-[13px]'
      )}
    >
      {formatBotItemNumber(number)}
    </span>
  )
}
