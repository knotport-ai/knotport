import { expect, it, vi } from 'vitest'
import { setUnreadDockBadgeCount } from './unread-badge'
const { badge, tray } = vi.hoisted(() => ({ badge: vi.fn(), tray: vi.fn() }))
vi.mock('electron', () => ({ app: { dock: { setBadge: badge } } }))
vi.mock('../tray/system-tray', () => ({ setTrayUnreadCount: tray }))
it('publishes absolute macOS totals and applies the opt-in only to the native Dock label', () => {
  const platform = process.platform
  try {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    setUnreadDockBadgeCount(6)
    setUnreadDockBadgeCount(6, false)
    setUnreadDockBadgeCount(105)
    setUnreadDockBadgeCount(0)
    expect(badge.mock.calls).toEqual([['6'], [''], ['99+'], ['']])
    expect(tray.mock.calls).toEqual([[6], [6], [105], [0]])
  } finally {
    Object.defineProperty(process, 'platform', { value: platform })
  }
})
