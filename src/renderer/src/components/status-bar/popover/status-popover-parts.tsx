import React from 'react'
import { ChevronRight } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'

// One type scale for every status-bar popover: 12.5px rows, 11px secondary text, 11.5px quiet headers.
export const STATUS_POPOVER_ROW_TEXT = 'text-[12.5px] leading-4'
export const STATUS_POPOVER_META_TEXT = 'text-2xs leading-[14px]'

/** Title and subtitle of a two-line row (hosts, sessions). */
export const STATUS_POPOVER_ROW_TITLE =
  'truncate text-[12.5px] leading-4 font-medium text-foreground'
export const STATUS_POPOVER_ROW_SUBTITLE =
  'flex min-w-0 items-center gap-1.5 text-2xs leading-[14px] text-(--status-popover-secondary) whitespace-nowrap'
/** A bare 16px line icon in a 20px column, so every row's text starts on one line. */
export const STATUS_POPOVER_ICON =
  'flex w-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4! [&_svg]:stroke-[1.5]'
export { STATUS_MENU_TWO_LINE_ROW as STATUS_POPOVER_TWO_LINE_ROW } from '@/components/ui/menu-item'

/** Small text action at a row's end (Connect, Disconnect, Open). */
export const STATUS_POPOVER_INLINE_ACTION =
  'inline-flex h-5 shrink-0 cursor-pointer items-center rounded-[5px] px-1.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40'

/** Single-line action shared by status panels. */
export const STATUS_POPOVER_ROW =
  'flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[12.5px] leading-4 text-foreground'

const BUTTON_ROW = cn(
  STATUS_POPOVER_ROW,
  'w-full cursor-pointer justify-between text-start outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-40'
)

export function StatusPopoverHeader({
  title,
  icon,
  meta,
  children,
  className
}: {
  title: React.ReactNode
  icon?: React.ReactNode
  /** Counts or scope beside the title, in the same muted tone. */
  meta?: React.ReactNode
  /** Small controls and icon buttons, right-aligned. */
  children?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex h-7 shrink-0 items-center gap-2 px-2', className)}>
      {icon ? (
        <span className="flex shrink-0 text-muted-foreground [&_svg]:size-3">{icon}</span>
      ) : null}
      <span
        title={typeof title === 'string' ? title : undefined}
        className="min-w-0 truncate text-[11.5px] leading-4 font-semibold text-muted-foreground"
      >
        {title}
      </span>
      {meta ? (
        <span
          className={cn(
            'min-w-0 truncate text-muted-foreground/80 tabular-nums',
            STATUS_POPOVER_META_TEXT
          )}
        >
          {meta}
        </span>
      ) : null}
      {children ? <div className="ms-auto flex shrink-0 items-center gap-1">{children}</div> : null}
    </div>
  )
}

export function StatusPopoverSeparator({ className }: { className?: string }): React.JSX.Element {
  return <div role="none" className={cn('h-2 shrink-0', className)} />
}

/** The outer surface owns the inset. Keep only the space between adjacent rows here. */
export function StatusPopoverSection({
  children,
  className
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <div className={cn('flex flex-col gap-0.5', className)}>{children}</div>
}

export function StatusPopoverSectionLabel({
  label,
  action,
  className
}: {
  label: React.ReactNode
  action?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex min-h-7 items-center gap-2 px-2', className)}>
      <span className="min-w-0 truncate text-[11.5px] font-semibold text-muted-foreground">
        {label}
      </span>
      {action ? <span className="ms-auto shrink-0">{action}</span> : null}
    </div>
  )
}

export function StatusPopoverEmpty({
  children,
  className
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'px-3 py-4 text-center text-muted-foreground',
        STATUS_POPOVER_META_TEXT,
        className
      )}
    >
      {children}
    </div>
  )
}

function ActionRowContent({
  icon,
  children,
  trailing,
  chevron
}: {
  icon?: React.ReactNode
  children: React.ReactNode
  trailing?: React.ReactNode
  chevron: boolean
}): React.JSX.Element {
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {icon ? (
          <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3.5">
            {icon}
          </span>
        ) : null}
        <span className="truncate text-xs font-medium">{children}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
        {trailing ? <span className={STATUS_POPOVER_META_TEXT}>{trailing}</span> : null}
        {chevron ? <ChevronRight aria-hidden className="size-3.5 opacity-70" /> : null}
      </span>
    </>
  )
}

/** A footer action inside a DropdownMenu, where rows must be menu items to stay keyboard reachable. */
export function StatusPopoverMenuAction({
  onSelect,
  disabled,
  icon,
  trailing,
  chevron = true,
  children
}: {
  onSelect: (event: Event) => void
  disabled?: boolean
  icon?: React.ReactNode
  trailing?: React.ReactNode
  chevron?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <DropdownMenuItem variant="status-row" disabled={disabled} onSelect={onSelect}>
      <ActionRowContent icon={icon} trailing={trailing} chevron={chevron}>
        {children}
      </ActionRowContent>
    </DropdownMenuItem>
  )
}

/** A footer action inside a Popover. */
export function StatusPopoverButtonAction({
  onClick,
  disabled,
  icon,
  trailing,
  chevron = true,
  className,
  children,
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon?: React.ReactNode
  trailing?: React.ReactNode
  chevron?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(BUTTON_ROW, className)}
      {...rest}
    >
      <ActionRowContent icon={icon} trailing={trailing} chevron={chevron}>
        {children}
      </ActionRowContent>
    </button>
  )
}
