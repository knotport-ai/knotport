import type React from 'react'
import { cn } from '@/lib/class-names'
import type { AppChromeLayout } from './use-app-chrome-layout'

type LeftColumnLayout = Pick<
  AppChromeLayout,
  | 'showSidebar'
  | 'sidebarOpen'
  | 'listHiddenByRailPage'
  | 'leftTitlebarChromeLayout'
  | 'leftSidebarStyle'
>

export function AppShellLeftColumn({
  layout,
  titlebarLeftControls,
  rail,
  list,
  statusBar
}: {
  layout: LeftColumnLayout
  titlebarLeftControls: React.ReactNode
  rail: React.ReactNode
  list: React.ReactNode
  /** The status strip at the foot of the list; the column clips it as the list folds. */
  statusBar?: React.ReactNode
}): React.JSX.Element {
  const { shouldMount, isFloating } = layout.leftTitlebarChromeLayout
  // Keep both slots mounted across page changes so the list retains drafts and the rail retains focus.
  return (
    <div
      data-app-left-column=""
      data-sidebar-tinted={layout.leftSidebarStyle ? '' : undefined}
      className="relative flex min-h-0 shrink-0 flex-row"
    >
      {layout.showSidebar && shouldMount ? (
        <div
          className={`titlebar-left absolute top-0 left-0 z-10${
            isFloating
              ? // As wide as the list while it folds, then its own controls: Back and Forward ride the list's edge.
                ' titlebar-left-floating right-0 min-w-max border-r border-border'
              : ' right-0 min-w-min'
          }`}
          style={layout.sidebarOpen ? layout.leftSidebarStyle : undefined}
        >
          {titlebarLeftControls}
        </div>
      ) : null}
      <div className="flex min-h-0 shrink-0 flex-col">
        {shouldMount ? <div className="h-(--app-header-height) shrink-0" /> : null}
        {rail}
      </div>
      {layout.showSidebar ? (
        <div
          data-left-column-list=""
          className={cn(
            'flex min-h-0 shrink-0 flex-col pb-(--shell-card-inset)',
            layout.listHiddenByRailPage
              ? 'w-0 overflow-hidden'
              : shouldMount && 'mt-(--app-header-height)'
          )}
        >
          <div className="flex min-h-0 flex-1">{list}</div>
          {statusBar ? (
            <div
              className={`w-0 min-w-full shrink-0 overflow-x-clip${layout.leftSidebarStyle ? ' bg-worktree-sidebar' : ''}`}
              style={layout.leftSidebarStyle}
            >
              {statusBar}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
