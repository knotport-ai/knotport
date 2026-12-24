import type { ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import type { ActivityBarPosition } from '../../../../../shared/ui-chrome/ui-chrome-types'

/** The right sidebar's content surface below the header row. The card around it (surface, gap and corners)
 *  comes from main.css [data-right-sidebar-open]; a side activity strip gets a 1px seam here. */
export function RightSidebarPanelCard({
  activityBarPosition,
  children
}: {
  activityBarPosition: ActivityBarPosition
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      // The app-rail shell clears the fill of the column that holds it (main.css [data-shell-card]).
      data-right-sidebar-panel-card=""
      data-activity-bar-position={activityBarPosition}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-sidebar',
        activityBarPosition === 'side' && 'border-r border-sidebar-border'
      )}
    >
      {children}
    </div>
  )
}
