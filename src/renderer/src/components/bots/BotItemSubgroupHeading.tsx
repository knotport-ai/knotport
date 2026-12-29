import type { ReactNode } from 'react'
import { cn } from '@/lib/class-names'

export function BotItemSubgroupHeading({
  icon,
  name,
  count,
  nameId,
  className,
  ...attributes
}: {
  /** A mark every row below shares, drawn once here instead of on each of them. */
  icon?: ReactNode
  name: string
  count: number
  nameId?: string
  className?: string
  'data-chat-task-section'?: string
  'data-needs-you-group'?: string
  'data-wait-group'?: string
}): React.JSX.Element {
  return (
    <div
      {...attributes}
      className={cn(
        'flex min-w-0 items-center gap-1 px-2 text-[11px] leading-4 select-none',
        className
      )}
    >
      {icon}
      <span id={nameId} className="truncate font-medium text-muted-foreground">
        {name}
      </span>
      {count > 0 ? <span className="tabular-nums text-muted-foreground/80">{count}</span> : null}
    </div>
  )
}
