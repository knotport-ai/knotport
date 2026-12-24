import React from 'react'
import { cn } from '@/lib/class-names'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export const APP_RAIL_ITEM_ATTRIBUTE = 'data-app-rail-item'

export const APP_RAIL_ICON_SIZE = 20
export const APP_RAIL_ICON_STROKE_WIDTH = 1.75

const APP_RAIL_ITEM_IDS = [
  'workspaces',
  'activity',
  'tasks',
  'automations',
  'artifacts',
  'skills',
  'customize',
  'more',
  'update',
  'control-center',
  'account'
] as const
export type AppRailItemId = (typeof APP_RAIL_ITEM_IDS)[number]

export function isAppRailItemId(value: unknown): value is AppRailItemId {
  return APP_RAIL_ITEM_IDS.some((id) => id === value)
}

type AppRailButtonProps = Omit<React.ComponentProps<'button'>, 'id'> & {
  itemId: AppRailItemId
  icon: React.ReactNode
  label: string
  active?: boolean
  /** Set for toggle buttons (e.g. Workspace board): styles like active but reads as pressed, not the current page. */
  pressed?: boolean
  /** False drops the tile's fill so the icon carries its own hover/active feedback (the account avatar). */
  tile?: boolean
  tabStop: boolean
}

export function AppRailButton({
  itemId,
  icon,
  label,
  active: activePage = false,
  pressed,
  tile = true,
  tabStop,
  className,
  ...props
}: AppRailButtonProps): React.JSX.Element {
  const active = activePage || pressed === true
  // The current page's tile is the sliding highlight in the top group; the account button sits outside it.
  const ownsActiveFill = pressed === true || itemId === 'account'
  return (
    <button
      type="button"
      {...props}
      {...{ [APP_RAIL_ITEM_ATTRIBUTE]: itemId }}
      tabIndex={tabStop ? 0 : -1}
      aria-label={label}
      aria-current={activePage ? 'page' : undefined}
      aria-pressed={pressed}
      // Only the fill fades: a fading text color restyles every shape of both icon drawings on each frame.
      className={cn(
        'group/rail-item relative flex size-10 shrink-0 items-center justify-center rounded-xl outline-none transition-[background-color] focus-visible:ring-2 focus-visible:ring-muted-foreground focus-visible:ring-offset-1 focus-visible:ring-offset-worktree-sidebar',
        active
          ? activePage
            ? 'text-theme-accent-ink'
            : 'text-foreground'
          : 'text-muted-foreground hover:text-foreground data-[state=open]:text-foreground',
        tile &&
          (active
            ? ownsActiveFill && 'bg-worktree-sidebar-foreground/10'
            : 'hover:bg-worktree-sidebar-foreground/6 data-[state=open]:bg-worktree-sidebar-foreground/10'),
        className
      )}
    >
      {icon}
    </button>
  )
}

/** Tooltip to the right of a rail button; it also shows on keyboard focus. */
export function RailItem({
  tooltip,
  children
}: {
  tooltip: React.ReactNode
  children: React.ReactElement
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        <span className="flex items-center gap-1.5">{tooltip}</span>
      </TooltipContent>
    </Tooltip>
  )
}
