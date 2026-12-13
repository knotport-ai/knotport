import React, { useState } from 'react'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  ActiveRightSidebarTab,
  ActivityBarPosition
} from '../../../../../shared/ui-chrome/ui-chrome-types'
import type { CheckStatus as CoarseCheckStatus } from '../../../../../shared/github/pull-requests/pull-request-types'
import { TopActivityOverflowMenu, type ActivityBarItem } from './activity-bar-buttons'
import { ActivityBarPositionMenuHost } from './lazy-activity-bar-position-menu'
import { useActivityBarContextPlugin } from './use-activity-bar-context-plugin'

type CheckStatus = CoarseCheckStatus | 'cancelled'

export function RightSidebarSideActivityBar({
  visibleItems,
  orderedItems,
  hiddenActiveItem,
  effectiveTab,
  onSelectTab,
  checksStatus,
  activityBarPosition,
  onChangeActivityBarPosition,
  isBotPage,
  children
}: {
  visibleItems: readonly ActivityBarItem[]
  orderedItems: ActivityBarItem[]
  hiddenActiveItem: ActivityBarItem | null | undefined
  effectiveTab: ActiveRightSidebarTab
  onSelectTab: (tab: ActiveRightSidebarTab, fromKeyboard: boolean) => void
  checksStatus: CheckStatus | null
  activityBarPosition: ActivityBarPosition
  onChangeActivityBarPosition: (position: ActivityBarPosition) => void
  isBotPage: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const contextPlugin = useActivityBarContextPlugin()
  const [contextMenuOpen, setContextMenuOpen] = useState(false)

  return (
    <ContextMenu onOpenChange={setContextMenuOpen}>
      <ContextMenuTrigger
        asChild
        onContextMenu={contextPlugin.onContextMenu}
        onPointerDown={contextPlugin.onPointerDown}
      >
        <div className="side-activity-bar-windows-inset flex w-10 min-w-[40px] flex-col items-center bg-app-canvas">
          <TooltipProvider>
            <SortableContext
              items={visibleItems.map((item) => item.id)}
              strategy={verticalListSortingStrategy}
            >
              {children}
            </SortableContext>
            {hiddenActiveItem ? (
              <TopActivityOverflowMenu
                items={[hiddenActiveItem]}
                activeTab={effectiveTab}
                onSelect={onSelectTab}
                checksStatus={checksStatus}
                arrangementItems={orderedItems}
                activityBarPosition={activityBarPosition}
                onChangeActivityBarPosition={onChangeActivityBarPosition}
                isBotPage={isBotPage}
              />
            ) : null}
          </TooltipProvider>
        </div>
      </ContextMenuTrigger>
      <ActivityBarPositionMenuHost
        open={contextMenuOpen}
        currentPosition={activityBarPosition}
        onChangePosition={onChangeActivityBarPosition}
        pluginKey={contextPlugin.pluginKey}
        itemId={contextPlugin.itemId}
        items={orderedItems}
        isBotPage={isBotPage}
      />
    </ContextMenu>
  )
}
