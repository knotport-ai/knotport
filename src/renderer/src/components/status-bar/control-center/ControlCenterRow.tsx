import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import {
  STATUS_POPOVER_ICON,
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_ROW_TITLE
} from '../popover/status-popover-parts'

export type ControlCenterRowProps = {
  icon: ReactNode
  title: string
  /** One line of state under the name. */
  status: ReactNode
  attention?: boolean
  trailing?: ReactNode
}

/** An icon, a name over one line of state, and what sits at the row's end. */
export function ControlCenterRowContent({
  icon,
  title,
  status,
  attention = false,
  trailing
}: ControlCenterRowProps): React.JSX.Element {
  return (
    <>
      <ControlCenterRowIcon attention={attention}>{icon}</ControlCenterRowIcon>
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className={STATUS_POPOVER_ROW_TITLE}>{title}</span>
        <span className={STATUS_POPOVER_ROW_SUBTITLE}>{status}</span>
      </span>
      {trailing}
    </>
  )
}

/** The bare icon, with a small dot while its row asks for something. */
function ControlCenterRowIcon({
  attention,
  children
}: {
  attention: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <span className={cn('relative', STATUS_POPOVER_ICON)}>
      {children}
      {attention ? (
        <span
          aria-hidden
          data-control-center-row-attention=""
          className="absolute end-0 -top-0.5 size-[5px] rounded-full bg-annotation-highlight"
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
