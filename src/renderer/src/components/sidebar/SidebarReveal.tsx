import React from 'react'
import { cn } from '@/lib/class-names'

/** How long a fold's rows take to open or close; its chevron turns with them. */
export const SIDEBAR_REVEAL_MS = 150

/** Rows that open and close as one short height reveal; mount them with `useAnimatedCollapseOpen`
 *  (instant under reduced motion). The clip margin keeps their focus rings. */
export function SidebarReveal({
  open,
  inert,
  children
}: {
  open: boolean
  inert: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'grid transition-[grid-template-rows] duration-150 ease-out motion-reduce:transition-none',
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
      )}
      inert={inert || undefined}
    >
      {/* min-w-0: overflow-clip is no scroll container, so long titles would widen the column past the sidebar. */}
      <div className="min-h-0 min-w-0 overflow-clip [overflow-clip-margin:3px]">{children}</div>
    </div>
  )
}
