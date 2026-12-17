import { app } from 'electron'
import {
  normalizeUnreadCount,
  unreadMessageLabel
} from '../../shared/notifications/unread-messages'
import { setTrayUnreadCount } from '../tray/system-tray'

export function setUnreadDockBadgeCount(count: number, dockEnabled = true): void {
  if (process.platform !== 'darwin') {
    return
  }
  const unread = normalizeUnreadCount(count)
  setTrayUnreadCount(unread)
  app.dock?.setBadge(dockEnabled ? unreadMessageLabel(unread) : '')
}
