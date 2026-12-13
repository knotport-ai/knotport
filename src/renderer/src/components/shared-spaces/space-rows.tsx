import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  LIST_TABLE_ROW_DETAIL_CLASS,
  LIST_TABLE_ROW_HIGHLIGHT_CLASS,
  LIST_TABLE_ROW_SELECTED_CLASS,
  LIST_TABLE_ROW_TITLE_CLASS
} from '@/lib/list-interaction/list-table-layout'

/** A square icon on the faint fill that marks a distinct object (file, space, task). */
export function SpaceIconTile({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-md bg-settings-surface-subtle text-muted-foreground [&_svg]:size-4',
        className
      )}
    >
      {children}
    </span>
  )
}

/** Section heading: sentence case, weight not capitals. */
export function SpaceSectionTitle({
  children,
  action,
  className
}: {
  children: ReactNode
  action?: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex min-h-7 items-center justify-between gap-3', className)}>
      <h3 className="text-settings-heading font-semibold text-foreground">{children}</h3>
      {action}
    </div>
  )
}

/**
 * One flat list row: no outline, only the shared hover and selected fill. A row with
 * `onSelect` is a button; trailing controls sit beside it so they are never nested in it.
 */
export function SpaceRow({
  leading,
  title,
  detail,
  trailing,
  onSelect,
  selected = false,
  className,
  titleClassName,
  ariaLabel
}: {
  leading?: ReactNode
  title: ReactNode
  detail?: ReactNode
  trailing?: ReactNode
  onSelect?: () => void
  selected?: boolean
  className?: string
  titleClassName?: string
  ariaLabel?: string
}): React.JSX.Element {
  const body = (
    <>
      {leading}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn(LIST_TABLE_ROW_TITLE_CLASS, 'truncate', titleClassName)}>{title}</span>
        {detail ? (
          <span className={cn(LIST_TABLE_ROW_DETAIL_CLASS, 'truncate')}>{detail}</span>
        ) : null}
      </span>
    </>
  )
  return (
    <div
      data-current={selected ? 'true' : undefined}
      className={cn(
        'flex min-h-12 items-center gap-3 px-2 py-2',
        LIST_TABLE_ROW_HIGHLIGHT_CLASS,
        '[--list-table-gutter:0px]',
        selected && LIST_TABLE_ROW_SELECTED_CLASS,
        className
      )}
    >
      {onSelect ? (
        <button
          type="button"
          aria-label={ariaLabel}
          aria-current={selected ? 'true' : undefined}
          onClick={onSelect}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
      )}
      {trailing ? <div className="flex shrink-0 items-center gap-1.5">{trailing}</div> : null}
    </div>
  )
}

export function SpaceEmptyLine({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="px-2 py-3 text-settings-detail text-muted-foreground">{children}</p>
}

/** One option of a choice list: a flat row that takes the selected fill and a check when chosen.
 *  Wrap in `RadioGroupItemSlot`, which supplies its role, checked state and arrow keys. */
export function SpaceChoiceRow({
  title,
  detail,
  className,
  ...props
}: Omit<React.ComponentProps<'button'>, 'title'> & {
  title: ReactNode
  detail?: ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'group flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left outline-none transition-colors hover:bg-list-row-hover focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-list-row-selected',
        className
      )}
    >
      <Check
        aria-hidden
        className="mt-0.5 size-4 shrink-0 opacity-0 group-data-[state=checked]:opacity-100"
      />
      <span className="flex min-w-0 flex-col">
        <span className="text-[13px] leading-5 text-foreground">{title}</span>
        {detail ? (
          <span className="text-settings-detail text-muted-foreground">{detail}</span>
        ) : null}
      </span>
    </button>
  )
}
