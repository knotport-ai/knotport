import type React from 'react'
import { useState } from 'react'
import { cn } from '@/lib/class-names'
import { APP_RAIL_BUTTON_PX, APP_RAIL_SLOT_PX } from './app-rail-overflow'

const BAR_INSET_PX = 11

/**
 * The current page's tile and the bar at the rail's edge. Moving to another button, the edge facing it leaves first and
 * the other follows, so both stretch on the way and settle back. A move made mid-flight continues from where they are.
 */
export function AppRailHighlight({ index }: { index: number }): React.JSX.Element {
  const [move, setMove] = useState({ index, down: true })
  if (move.index !== index) {
    setMove({ index, down: index > move.index })
  }
  const top = index * APP_RAIL_SLOT_PX
  const bottom = top + APP_RAIL_BUTTON_PX
  return (
    // No height, so a `bottom` offset is a distance from the group's top and stays put as buttons come and go.
    <div
      aria-hidden
      data-app-rail-highlight={index}
      className="pointer-events-none absolute inset-x-0 top-0 h-0"
    >
      <span
        className={cn(
          'absolute inset-x-0 rounded-xl bg-worktree-sidebar-foreground/10',
          move.down
            ? 'motion-safe:[transition:bottom_300ms_var(--ease-spring-settle),top_500ms_var(--ease-spring-settle)]'
            : 'motion-safe:[transition:top_300ms_var(--ease-spring-settle),bottom_500ms_var(--ease-spring-settle)]'
        )}
        style={{ top, bottom: -bottom }}
      />
      <span
        className={cn(
          'absolute -left-1.5 w-[3px] rounded-full bg-theme-accent-ink forced-colors:bg-[Highlight]',
          move.down
            ? 'motion-safe:[transition:bottom_250ms_var(--ease-spring-settle),top_575ms_var(--ease-spring-settle)]'
            : 'motion-safe:[transition:top_250ms_var(--ease-spring-settle),bottom_575ms_var(--ease-spring-settle)]'
        )}
        style={{ top: top + BAR_INSET_PX, bottom: BAR_INSET_PX - bottom }}
      />
    </div>
  )
}
