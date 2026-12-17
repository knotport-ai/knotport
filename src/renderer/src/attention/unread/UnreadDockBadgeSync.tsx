import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { useMessageCounts } from './message-counts'

function publish(count: number, dockEnabled: boolean): void {
  void window.api?.app?.setUnreadDockBadgeCount?.(count, dockEnabled).catch(() => {})
}

/** The menu bar always receives the message total. The Dock has its own opt-in. */
export function UnreadDockBadgeSync(): null {
  const count = useMessageCounts((s) => s.total)
  const enabled = useAppStore((s) => s.settings?.notifications?.dockUnreadBadge === true)
  useEffect(() => {
    publish(count, enabled)
  }, [count, enabled])
  useEffect(() => () => publish(0, false), [])
  return null
}
