import React, { Suspense, useId } from 'react'
import { Bell } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import {
  ACTIVITY_FLOATING_POPOVER_ID,
  ActivityFloatingPopover
} from '@/components/activity/ActivityFloatingPopover'
import { useActivityPopoverOpen } from '@/components/activity/activity-popover-store'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { useActivityInboxAttention } from '@/components/activity/inbox/use-activity-inbox-dot'
import { APP_RAIL_ICON_SIZE, APP_RAIL_ICON_STROKE_WIDTH, AppRailButton } from './AppRailButton'

// Loaded only once an unread mark exists, so the rail pays nothing for it otherwise. Optional: a failed load
// costs a stale dot, never a window reload.
const ActivityInboxUnreadMarkPruner = lazyWithRetry(
  () => import('@/components/activity/inbox/ActivityInboxUnreadMarkPruner'),
  { reloadKey: 'activity-unread-mark-pruner', canRecover: () => false }
)
const renderNothing = (): null => null

/** Activity's rail button, right under Workspaces: toggles an anchored floating Activity popover without replacing the left sidebar. */
export function ActivityRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const label = t('appRail.activity', 'Activity')
  const dotId = useId()
  const open = useActivityPopoverOpen()
  return (
    <ActivityFloatingPopover tooltip={label} inbox>
      <AppRailButton
        itemId="activity"
        className="relative"
        icon={
          <>
            <Bell size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
            <ActivityRailDot id={dotId} />
          </>
        }
        label={label}
        pressed={open}
        aria-expanded={open}
        aria-controls={open ? ACTIVITY_FLOATING_POPOVER_ID : undefined}
        aria-describedby={dotId}
        tabStop={tabStop}
      />
    </ActivityFloatingPopover>
  )
}

/** Its own leaf, so a change in what needs you re-renders only the dot and never the rail. */
const ActivityRailDot = React.memo(function ActivityRailDot({
  id
}: {
  id: string
}): React.JSX.Element {
  const t = useTranslate()
  const { agents, bots, friendRequests, unreadMarkBotKeys } = useActivityInboxAttention()
  const hasActivity = agents || bots || friendRequests > 0
  return (
    <>
      {/* Mounted while the inbox is open too (it stands down then), so closing the inbox re-reads nothing. */}
      {unreadMarkBotKeys ? (
        // A failed chunk load is a LazyChunkLoadError, which the boundary never reports; a real crash is.
        <RecoverableRenderErrorBoundary
          boundaryId="activity-unread-mark-pruner"
          surface="sidebar"
          fallback={renderNothing}
        >
          <Suspense fallback={null}>
            <ActivityInboxUnreadMarkPruner botKeys={unreadMarkBotKeys} />
          </Suspense>
        </RecoverableRenderErrorBoundary>
      ) : null}
      {/* Always present, so the button's aria-describedby never names a missing element; empty without activity. */}
      <span id={id} className="sr-only">
        {hasActivity ? t('appRail.activityNew', 'New activity') : ''}
      </span>
      {hasActivity ? (
        <span
          aria-hidden
          // The workspace cards' unread dot, ringed in the rail's color so it reads as cut out of the bell.
          className="pointer-events-none absolute top-[5px] right-[5px] size-[7px] rounded-full bg-unread ring-2 ring-worktree-sidebar"
        />
      ) : null}
    </>
  )
})
