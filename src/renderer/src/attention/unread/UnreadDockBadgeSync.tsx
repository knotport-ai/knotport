import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import {
  selectActivityUnreadCount,
  useActivityUnreadProjection
} from '@/components/activity/inbox/activity-unread-projection'
import { selectUnreadMessageTotal, useMessageCounts } from './message-counts'

function publish(count: number, dockEnabled: boolean): void {
  void window.api?.app?.setUnreadDockBadgeCount?.(count, dockEnabled).catch(() => {})
}

/**
 * The menu bar always receives the count; the Dock has its own opt-in. Both show unread Activity (the very
 * rows Unreads lists, the number on the rail's bell) plus unread conversations (DM and group cursors and each
 * bot's own chats, shown on the Chats rail and the sidebar rows). The two never overlap: a legacy group's
 * completed turns are Activity's and are published only as that row's pill.
 */
export function UnreadDockBadgeSync(): null {
  const activity = useActivityUnreadProjection(selectActivityUnreadCount)
  const messages = useMessageCounts(selectUnreadMessageTotal)
  const enabled = useAppStore((s) => s.settings?.notifications?.dockUnreadBadge === true)
  const count = activity + messages
  useEffect(() => {
    publish(count, enabled)
  }, [count, enabled])
  useEffect(() => () => publish(0, false), [])
  return null
}
