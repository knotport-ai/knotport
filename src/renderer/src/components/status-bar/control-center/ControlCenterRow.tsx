import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import {
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_ROW_TITLE
} from '../popover/status-popover-parts'

export type ControlCenterRowProps = {
  icon: ReactNode
  title: string
  /** One line of state under the name. */
  status: ReactNode
  /** Fills the icon while the thing it names is on. */
  on?: boolean
  attention?: boolean
  trailing?: ReactNode
}

/** An icon, a name over one line of state, and what sits at the row's end. */
export function ControlCenterRowContent({
  icon,
  title,
  status,
  on = false,
  attention = false,
  trailing
}: ControlCenterRowProps): React.JSX.Element {
  return (
    <>
      <ControlCenterRowIcon on={on} attention={attention}>
        {icon}
      </ControlCenterRowIcon>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={STATUS_POPOVER_ROW_TITLE}>{title}</span>
        <span className={STATUS_POPOVER_ROW_SUBTITLE}>{status}</span>
      </span>
      {trailing}
    </>
  )
}

export function ControlCenterRowIcon({
  on = false,
  attention = false,
  children
}: {
  on?: boolean
  attention?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'relative flex size-7 shrink-0 items-center justify-center rounded-lg',
        on ? 'bg-foreground text-background' : 'bg-foreground/[0.06] text-foreground'
      )}
    >
      {children}
      {attention ? (
        <span
          aria-hidden
          data-control-center-row-attention=""
          className="absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-annotation-highlight"
        />
      ) : null}
    </span>
  )
}

/** A row that opens a panel. Without `onSelect` it only reports. */
export function ControlCenterActionRow({
  rowId,
  onSelect,
  trailing,
  ...row
}: ControlCenterRowProps & { rowId: string; onSelect?: () => void }): React.JSX.Element {
  return (
    <DropdownMenuItem
      variant="status-two-line"
      data-control-center-row={rowId}
      aria-disabled={onSelect ? undefined : true}
      // A row that only reports reads at full strength.
      className="aria-disabled:opacity-100"
      onSelect={(event) => {
        if (onSelect) {
          onSelect()
        } else {
          event.preventDefault()
        }
      }}
    >
      <ControlCenterRowContent
        {...row}
        trailing={
          trailing ??
          (onSelect ? (
            <ChevronRight aria-hidden className="size-3.5 text-muted-foreground opacity-70" />
          ) : null)
        }
      />
    </DropdownMenuItem>
  )
}
