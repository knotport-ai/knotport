import React, { useState } from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import type {
  ActiveRightSidebarTab,
  ActivityBarPosition
} from '../../../../../shared/ui-chrome/ui-chrome-types'
import type { CheckStatus as CoarseCheckStatus } from '../../../../../shared/github/pull-requests/pull-request-types'
type CheckStatus = CoarseCheckStatus | 'cancelled'
import { cn } from '@/lib/class-names'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TopActivityOverflowMenu, type ActivityBarItem } from './activity-bar-buttons'
import type { TopActivityBarLayout } from './activity-bar-overflow'
import { SortableActivityButton } from './sortable-activity-button'
import { trackFirstTabCardJoin } from '@/components/tab-bar/strip/first-tab-card-join'
import { SortableContext, horizontalListSortingStrategy } from '@dnd-kit/sortable'

import { ActivityBarPositionMenuHost } from './lazy-activity-bar-position-menu'
import { useActivityBarContextPlugin } from './use-activity-bar-context-plugin'
import {
  RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME,
  RIGHT_SIDEBAR_TOP_ACTIVITY_STRIP_CLASS_NAME,
  RIGHT_SIDEBAR_WINDOWS_TOP_ACTIVITY_STRIP_CLASS_NAME
} from '../layout/right-sidebar-titlebar-drag-regions'

export function RightSidebarTopActivityBar({
  hasDesktopWindowChrome,
  topActivityStripRef,
  topActivityLayout,
  effectiveTab,
  onSelectTab,
  checksStatus,
  closeButton,
  activityBarPosition,
  onChangeActivityBarPosition,
  arrangementItems,
  hiddenActiveItem,
  isBotPage = false,
  placement = 'titlebar'
}: {
  /** With desktop window chrome the tabs leave the titlebar for the top of the panel card. */
  placement?: 'titlebar' | 'card'
  arrangementItems: ActivityBarItem[]
  hiddenActiveItem?: ActivityBarItem
  isBotPage?: boolean
  hasDesktopWindowChrome: boolean
  topActivityStripRef: (node: HTMLDivElement | null) => void
  topActivityLayout: TopActivityBarLayout<ActivityBarItem>
  effectiveTab: ActiveRightSidebarTab
  onSelectTab: (tab: ActiveRightSidebarTab, fromKeyboard: boolean) => void
  checksStatus: CheckStatus | null
  closeButton: React.ReactNode
  activityBarPosition: ActivityBarPosition
  onChangeActivityBarPosition: (pos: ActivityBarPosition) => void
}): React.JSX.Element {
  const contextPlugin = useActivityBarContextPlugin()
  const flushStripRef = useComposedRefs<HTMLDivElement>(topActivityStripRef, trackFirstTabCardJoin)
  const [contextMenuOpen, setContextMenuOpen] = useState(false)
  const tabs = (
    <SortableContext
      items={topActivityLayout.visibleItems.map((item) => item.id)}
      strategy={horizontalListSortingStrategy}
    >
      {topActivityLayout.visibleItems.map((item) => (
        <SortableActivityButton
          key={item.id}
          item={item}
          active={effectiveTab === item.id}
          onClick={(fromKeyboard) => onSelectTab(item.id, fromKeyboard)}
          layout="top"
          statusIndicator={item.id === 'checks' ? checksStatus : null}
          compact={topActivityLayout.compactIds.has(item.id)}
        />
      ))}
    </SortableContext>
  )
  const overflowItems = hiddenActiveItem
    ? [...topActivityLayout.overflowItems, hiddenActiveItem]
    : topActivityLayout.overflowItems
  const stripItemIds = new Set(topActivityLayout.visibleItems.map((item) => item.id))
  const overflowMenu = overflowItems.length > 0 && (
    <TopActivityOverflowMenu
      items={overflowItems}
      activeTab={effectiveTab}
      onSelect={onSelectTab}
      checksStatus={checksStatus}
      arrangementItems={arrangementItems}
      activityBarPosition={activityBarPosition}
      onChangeActivityBarPosition={onChangeActivityBarPosition}
      isBotPage={isBotPage}
      stripItemIds={stripItemIds}
    />
  )
  if (hasDesktopWindowChrome && placement === 'titlebar') {
    return (
      <div className="flex h-(--app-header-height) min-h-(--app-header-height) items-center pt-1 right-sidebar-header-inset right-sidebar-header-drag">
        <TooltipProvider>
          <div
            className={cn(
              'ml-auto flex shrink-0 items-center pr-1',
              RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME
            )}
          >
            {closeButton}
          </div>
        </TooltipProvider>
      </div>
    )
  }
  return (
    <ContextMenu onOpenChange={setContextMenuOpen}>
      {hasDesktopWindowChrome ? (
        <TooltipProvider>
          <ContextMenuTrigger
            asChild
            onContextMenu={contextPlugin.onContextMenu}
            onPointerDown={contextPlugin.onPointerDown}
          >
            <div className="h-(--tab-strip-height) shrink-0" data-tab-strip-band="card">
              <div
                ref={topActivityStripRef}
                data-tab-strip-row=""
                className={RIGHT_SIDEBAR_WINDOWS_TOP_ACTIVITY_STRIP_CLASS_NAME}
              >
                {/* Keep navigation in the body so custom desktop titlebars remain visually native and uncrowded. */}
                <div className="terminal-tab-strip flex h-full min-w-0 flex-1 shrink items-center gap-tab-strip-gap">
                  {tabs}
                </div>
                {overflowMenu}
              </div>
            </div>
          </ContextMenuTrigger>
        </TooltipProvider>
      ) : (
        <div
          data-tab-strip-band="glass"
          className="flex h-(--app-header-height) min-h-(--app-header-height) items-start right-sidebar-header-inset right-sidebar-header-drag"
        >
          <TooltipProvider>
            <ContextMenuTrigger
              asChild
              onContextMenu={contextPlugin.onContextMenu}
              onPointerDown={contextPlugin.onPointerDown}
            >
              <div
                ref={flushStripRef}
                data-tab-strip-row=""
                data-tab-strip-flush=""
                className={RIGHT_SIDEBAR_TOP_ACTIVITY_STRIP_CLASS_NAME}
              >
                <div
                  className={cn(
                    'flex h-full min-w-0 shrink items-center',
                    RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME
                  )}
                >
                  {/* Use More for overflow because this narrow titlebar also holds close/window controls. */}
                  <div className="terminal-tab-strip flex h-full min-w-0 shrink items-center gap-tab-strip-gap">
                    {tabs}
                  </div>
                  {overflowMenu}
                </div>
              </div>
            </ContextMenuTrigger>
            <div
              className={cn(
                'flex h-full shrink-0 items-center pt-1 pr-1',
                RIGHT_SIDEBAR_HEADER_NO_DRAG_CLASS_NAME
              )}
            >
              {closeButton}
            </div>
          </TooltipProvider>
        </div>
      )}
      <ActivityBarPositionMenuHost
        open={contextMenuOpen}
        currentPosition={activityBarPosition}
        onChangePosition={onChangeActivityBarPosition}
        pluginKey={contextPlugin.pluginKey}
        itemId={contextPlugin.itemId}
        items={arrangementItems}
        isBotPage={isBotPage}
        stripItemIds={stripItemIds}
      />
    </ContextMenu>
  )
}
