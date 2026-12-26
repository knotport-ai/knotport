import { useId } from 'react'
import type * as React from 'react'

import { cn } from '@/lib/class-names'

/**
 * Long content such as run output, transcripts and reports: a tonal card at the `--radius`
 * step with its 18px label row 6px above, no header strip, and S1's 12px inset. Label row, 28px
 * rows and the card's 4px top and bottom keep stacked cards on a 4px rhythm.
 */
function ContentCard({
  label,
  actions,
  flush = false,
  plain = false,
  className,
  bodyClassName,
  children,
  ...props
}: Omit<React.ComponentProps<'section'>, 'title'> & {
  label: React.ReactNode
  /** Quiet controls on the label's row, such as Copy or a count; they end at the card's edge. */
  actions?: React.ReactNode
  /** The children pad themselves, e.g. list rows or a body above a footer rule. */
  flush?: boolean
  /** On the page's own surface: the label names a group and no tonal card follows. */
  plain?: boolean
  /** Classes for the inset body, e.g. `flex-1` to fill a stretched section. */
  bodyClassName?: string
}) {
  const labelId = useId()
  return (
    <section
      data-slot="content-card"
      aria-labelledby={labelId}
      className={cn('min-w-0', className)}
      {...props}
    >
      <div className="mb-1.5 flex h-[18px] min-w-0 items-center justify-between gap-2">
        <h3
          id={labelId}
          className="min-w-0 truncate text-[11px] font-semibold text-muted-foreground"
        >
          {label}
        </h3>
        {actions}
      </div>
      <div
        className={cn(
          'min-w-0',
          !plain && 'rounded-lg bg-surface-inner',
          !plain && !flush && 'px-3 pt-[11px] pb-3',
          bodyClassName
        )}
      >
        {children}
      </div>
    </section>
  )
}

export { ContentCard }
