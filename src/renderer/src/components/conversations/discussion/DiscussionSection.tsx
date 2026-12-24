// One titled part of a discussion's timeline, set apart by space alone, without a line or a box.
import { useId } from 'react'
import { cn } from '@/lib/class-names'

export function DiscussionSection({
  title,
  detail,
  first = false,
  children
}: {
  title: string
  /** Muted words at the heading's end. */
  detail?: React.ReactNode
  first?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={cn('flex flex-col gap-2.5 pb-3.5', first ? 'pt-3.5' : 'pt-2')}
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <h3 id={id} className="min-w-0 flex-1 text-xs font-semibold text-foreground">
          {title}
        </h3>
        {detail ? (
          <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{detail}</span>
        ) : null}
      </div>
      {children}
    </section>
  )
}
