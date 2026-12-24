import type React from 'react'
import { APP_RAIL_WIDTH } from './app-rail-layout'

/** The shell and its drawers reserve this same width even when the workspace list is collapsed. */
export function AppRailFrame({
  label,
  style,
  children
}: {
  label: string
  style?: React.CSSProperties
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <nav
      aria-label={label}
      style={{ ...style, width: APP_RAIL_WIDTH }}
      className="group/rail relative flex min-h-0 flex-1 shrink-0 flex-col bg-worktree-sidebar after:pointer-events-none after:absolute after:top-2.5 after:right-0 after:bottom-2.5 after:w-px after:bg-worktree-sidebar-section-divider"
    >
      {children}
    </nav>
  )
}
