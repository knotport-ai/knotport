// One question of an ask, its number hanging beside it: the number takes the question's own type from
// `className`, sits on its first line, and every wrapped line starts under the question's words.
import { cn } from '@/lib/class-names'

export function BotItemNumberedQuestion({
  number,
  className,
  children
}: {
  /** Counted from 1; null for an ask of one question, which shows no number. */
  number: number | null
  /** Sets the size and line height the number and the question share. */
  className: string
  children: React.ReactNode
}): React.JSX.Element {
  if (number === null) {
    return <div className={className}>{children}</div>
  }
  return (
    <div className={cn('flex items-baseline gap-1.5', className)}>
      <span data-bot-item-question-number="" className="shrink-0 tabular-nums">
        {number}.
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
