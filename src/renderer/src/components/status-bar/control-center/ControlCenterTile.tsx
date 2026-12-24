import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { STATUS_TILE_CLASS } from '@/components/ui/menu-item'
import { cn } from '@/lib/class-names'
import {
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_ROW_TITLE
} from '../popover/status-popover-parts'

type TileProps = {
  icon: ReactNode
  title: string
  /** Fills the icon's disc while the thing it names is on. */
  on?: boolean
  attention?: boolean
  trailing?: ReactNode
  children: ReactNode
}

function TileContent({
  icon,
  title,
  on = false,
  attention = false,
  trailing,
  children
}: TileProps): React.JSX.Element {
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            'relative flex size-[26px] shrink-0 items-center justify-center rounded-full',
            on ? 'bg-foreground text-background' : 'bg-foreground/[0.08] text-foreground'
          )}
        >
          {icon}
          {attention ? (
            <span
              aria-hidden
              data-control-center-tile-attention=""
              className="absolute end-0 top-0 size-1.5 rounded-full bg-annotation-highlight"
            />
          ) : null}
        </span>
        <span className={cn('min-w-0 flex-1', STATUS_POPOVER_ROW_TITLE)}>{title}</span>
        {trailing}
      </span>
      {children}
    </>
  )
}

/** A tile that opens a panel. Without `onSelect` it only reports. */
export function ControlCenterActionTile({
  tileId,
  status,
  onSelect,
  trailing,
  ...tile
}: Omit<TileProps, 'children'> & {
  tileId: string
  status: ReactNode
  onSelect?: () => void
}): React.JSX.Element {
  return (
    <DropdownMenuItem
      variant="status-tile"
      data-control-center-tile={tileId}
      aria-disabled={onSelect ? undefined : true}
      onSelect={(event) => {
        if (onSelect) {
          onSelect()
        } else {
          event.preventDefault()
        }
      }}
    >
      <TileContent
        {...tile}
        trailing={
          trailing ??
          (onSelect ? (
            <ChevronRight aria-hidden className="size-3.5 text-muted-foreground opacity-70" />
          ) : null)
        }
      >
        <span className={STATUS_POPOVER_ROW_SUBTITLE}>{status}</span>
      </TileContent>
    </DropdownMenuItem>
  )
}

/** A tile with its control inside. */
export function ControlCenterControlTile({
  tileId,
  ...tile
}: TileProps & { tileId: string }): React.JSX.Element {
  return (
    <div data-control-center-tile={tileId} className={STATUS_TILE_CLASS}>
      <TileContent {...tile} />
    </div>
  )
}
