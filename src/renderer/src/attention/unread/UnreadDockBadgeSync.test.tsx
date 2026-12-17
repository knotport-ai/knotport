// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { getDefaultNotificationSettings } from '../../../../shared/notifications/notification-settings-defaults'
import { UnreadDockBadgeSync } from './UnreadDockBadgeSync'
import { publishMessageCount, useMessageCounts } from './message-counts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useMessageCounts.setState({ rows: new Map(), total: 0 })
  useAppStore.setState({ settings: null })
})

it('sends a single absolute total independently of the Dock opt-in and clears on read', () => {
  const setUnreadDockBadgeCount = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('api', { app: { setUnreadDockBadgeCount } })
  const settings = createGlobalSettingsFixture()
  expect(getDefaultNotificationSettings().dockUnreadBadge).toBe(false)
  useAppStore.setState({ settings })
  render(<UnreadDockBadgeSync />)
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(0, false)
  act(() => {
    publishMessageCount('conversations', 4)
    publishMessageCount('local/bot', 2)
  })
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(6, false)
  const calls = setUnreadDockBadgeCount.mock.calls.length
  act(() => {
    publishMessageCount('local/bot', 2)
    window.dispatchEvent(new Event('focus'))
  })
  expect(setUnreadDockBadgeCount).toHaveBeenCalledTimes(calls)
  act(() =>
    useAppStore.setState({
      settings: { ...settings, notifications: { ...settings.notifications, dockUnreadBadge: true } }
    })
  )
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(6, true)
  act(() => {
    publishMessageCount('conversations', 0)
    publishMessageCount('local/bot', 0)
  })
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(0, true)
})
