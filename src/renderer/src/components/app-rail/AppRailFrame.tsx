import type React from 'react'
import { cn } from '@/lib/class-names'
import { APP_RAIL_WIDTH } from './app-rail-layout'

/** The shell and its drawers reserve this same width even when the workspace list is collapsed. */
export function AppRailFrame({
  label,
  style,
  divided,
  children
}: {
  label: string
  style?: React.CSSProperties
  /** A list sits beside the rail. Beside a page card there is no line: the card's own edge separates them. */
  divided: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <nav
      aria-label={label}
      style={{ ...style, width: APP_RAIL_WIDTH }}
      className={cn(
        'group/rail relative flex min-h-0 flex-1 shrink-0 flex-col bg-worktree-sidebar',
        // Ends level with the account button and the status strip, above the cards' rounded corners.
        'after:pointer-events-none after:absolute after:top-2.5 after:right-0 after:bottom-[22px] after:w-px after:bg-worktree-sidebar-section-divider motion-safe:after:transition-opacity motion-safe:after:duration-210',
        !divided && 'after:opacity-0'
      )}
    >
      {children}
    </nav>
  )
}
