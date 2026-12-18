import { cn } from '@/lib/class-names'
import { UnreadMessagePill } from '@/attention/unread/UnreadMessagePill'
import React, { useId } from 'react'
import { Bell } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ACTIVITY_FLOATING_POPOVER_ID,
  ActivityFloatingPopover
} from '@/components/activity/ActivityFloatingPopover'
import { useActivityPopoverOpen } from '@/components/activity/activity-popover-store'
import {
  selectActivityUnreadCount,
  useActivityUnreadProjection
} from '@/components/activity/inbox/activity-unread-projection'
import { useActivityPeopleRequests } from '@/components/activity/inbox/use-activity-people-requests'
import { APP_RAIL_ICON_SIZE, APP_RAIL_ICON_STROKE_WIDTH, AppRailButton } from './AppRailButton'

/**
 * Activity's rail button, right under Workspaces: toggles an anchored floating Activity popover without replacing
 * the left sidebar. Its number is the unread projection's count: exactly the rows Activity's Unreads shows.
 */
export function ActivityRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const count = useActivityUnreadProjection(selectActivityUnreadCount)
  const label = count
    ? t('appRail.activityUnread', 'Activity, {{count}} unread', { count })
    : t('appRail.activity', 'Activity')
  const dotId = useId()
  const open = useActivityPopoverOpen()
  return (
    <ActivityFloatingPopover tooltip={label} inbox>
      <AppRailButton
        itemId="activity"
        className="relative"
        icon={
          <>
            <Bell
              className={
                count > 9
                  ? 'translate-y-1.5 text-foreground opacity-100!'
                  : count
                    ? 'translate-y-0.5 -translate-x-0.5 text-foreground opacity-100!'
                    : undefined
              }
              size={APP_RAIL_ICON_SIZE}
              strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
              aria-hidden
            />
            <ActivityRailDot id={dotId} count={count} />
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

/** Its own leaf, so a change in People requests re-renders only the dot and never the rail. */
const ActivityRailDot = React.memo(function ActivityRailDot({
  id,
  count
}: {
  count: number
  id: string
}): React.JSX.Element {
  const t = useTranslate()
  // The dot is People's: a request waiting that the number may not count (a nearby comparison has no row).
  const peopleRequests = useActivityPeopleRequests()
  return (
    <>
      {/* Always present, so the button's aria-describedby never names a missing element; empty without requests. */}
      <span id={id} className="sr-only">
        {peopleRequests > 0
          ? t('people.requests.waiting', 'Requests, {{count}} waiting', { count: peopleRequests })
          : ''}
      </span>
      {count ? (
        <UnreadMessagePill
          count={count}
          rail
          label={t('activityInbox.unreadCount', '{{count}} unread', { count })}
        />
      ) : null}
      {peopleRequests > 0 ? (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute size-[5px] rounded-full bg-activity-bell-dot',
            count ? 'bottom-0.5 left-0.5' : 'top-[5px] right-[5px]'
          )}
        />
      ) : null}
    </>
  )
})
