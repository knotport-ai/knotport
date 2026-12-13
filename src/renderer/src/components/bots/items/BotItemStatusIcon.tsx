// An item's status glyph: Planned a dashed ring, In progress a still yellow ring with its right half
// filled (still, so a list of open items does not spin; the worker chip keeps the spinner), Waiting a
// grey ring with its lower half filled, Needs you an orange dot (grey once stale), Done a check,
// Canceled a slashed circle.
import { CircleCheck, CircleSlash } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { BotItemStatus } from '../../../../../shared/bots/bot-items'

// Every glyph shares one compact 9 px box and crisp stroke so sidebar and panel rows read cleanly.
const BOX = 'size-[9px] shrink-0'
const RING = `${BOX} rounded-full border-[1.5px]`
const LUCIDE = { size: 9, strokeWidth: 1.75, absoluteStrokeWidth: true } as const

export function BotItemStatusIcon({
  status,
  stale = false,
  className
}: {
  status: BotItemStatus
  stale?: boolean
  className?: string
}): React.JSX.Element {
  switch (status) {
    case 'needs_you':
      return (
        <span
          aria-hidden
          className={cn(
            BOX,
            'rounded-full',
            stale ? 'bg-muted-foreground/60' : 'bg-agent-question',
            className
          )}
        />
      )
    case 'working':
      return (
        // Waiting's ring, yellow, with its right half filled.
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={3.6}
          className={cn(BOX, 'text-agent-working', className)}
        >
          <circle cx="12" cy="12" r="9.2" />
          <path d="M12 4.6a7.4 7.4 0 0 1 0 14.8z" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'waiting':
      return (
        // Lucide's ring at the same 10 px and 2 px stroke as Done and Canceled.
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={3.6}
          className={cn(BOX, 'text-muted-foreground', className)}
        >
          <circle cx="12" cy="12" r="9.2" />
          <path d="M4.6 12a7.4 7.4 0 0 0 14.8 0z" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'planned':
      return (
        <span
          aria-hidden
          className={cn(RING, 'border-dashed border-muted-foreground', className)}
        />
      )
    case 'done':
      return (
        <CircleCheck
          aria-hidden
          {...LUCIDE}
          className={cn(BOX, 'text-status-success', className)}
        />
      )
    case 'canceled':
      return (
        <CircleSlash
          aria-hidden
          {...LUCIDE}
          className={cn(BOX, 'text-muted-foreground', className)}
        />
      )
  }
}
