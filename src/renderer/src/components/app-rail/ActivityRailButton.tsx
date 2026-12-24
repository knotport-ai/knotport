import { UnreadMessagePill } from '@/attention/unread/UnreadMessagePill'
import { Bell } from '@/components/icons/motion-line-icons'
import { useTranslate } from '@/i18n/use-translate'
import {
  ACTIVITY_FLOATING_POPOVER_ID,
  ActivityFloatingPopover
} from '@/components/activity/ActivityFloatingPopover'
import { useActivityPopoverOpen } from '@/components/activity/activity-popover-store'
import {
  selectActivityNeedsYouCount,
  useActivityUnreadProjection
} from '@/components/activity/inbox/activity-unread-projection'
import { AppRailButton } from './AppRailButton'
import { AppRailIcon } from './AppRailIcon'

/**
 * Toggles Activity from the rail. The badge counts requests that still need the owner's action.
 */
export function ActivityRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const count = useActivityUnreadProjection(selectActivityNeedsYouCount)
  const label = count
    ? t('appRail.activityAwaitingAction', 'Activity, {{count}} awaiting action', { count })
    : t('appRail.activity', 'Activity')
  const open = useActivityPopoverOpen()
  return (
    <ActivityFloatingPopover tooltip={label} inbox>
      <AppRailButton
        itemId="activity"
        icon={
          <>
            <AppRailIcon icon={Bell} selected={open} />
            {count > 0 ? (
              <UnreadMessagePill
                count={count}
                rail
                label={t('activityInbox.awaitingActionCount', '{{count}} awaiting action', {
                  count
                })}
              />
            ) : null}
          </>
        }
        className={count ? 'text-foreground' : undefined}
        label={label}
        pressed={open}
        aria-expanded={open}
        aria-controls={open ? ACTIVITY_FLOATING_POPOVER_ID : undefined}
        tabStop={tabStop}
      />
    </ActivityFloatingPopover>
  )
}
