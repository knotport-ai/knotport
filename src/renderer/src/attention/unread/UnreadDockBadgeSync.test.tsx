// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { getDefaultNotificationSettings } from '../../../../shared/notifications/notification-settings-defaults'
import {
  EMPTY_ACTIVITY_UNREAD_PROJECTION,
  publishActivityUnreadProjection,
  resetActivityUnreadProjectionForTest
} from '@/components/activity/inbox/activity-unread-projection'
import { publishMessageCount, publishUnreadMessages, useMessageCounts } from './message-counts'
import { UnreadDockBadgeSync } from './UnreadDockBadgeSync'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetActivityUnreadProjectionForTest()
  useMessageCounts.setState({ rows: new Map(), messages: new Map() })
  useAppStore.setState({ settings: null })
})

const projectionOf = (count: number) => ({ ...EMPTY_ACTIVITY_UNREAD_PROJECTION, count })

it('sends unread Activity plus unread conversations independently of the Dock opt-in, and clears with them', () => {
  const setUnreadDockBadgeCount = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('api', { app: { setUnreadDockBadgeCount } })
  const settings = createGlobalSettingsFixture()
  expect(getDefaultNotificationSettings().dockUnreadBadge).toBe(false)
  useAppStore.setState({ settings })
  render(<UnreadDockBadgeSync />)
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(0, false)
  act(() => publishActivityUnreadProjection(projectionOf(6)))
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(6, false)
  act(() => {
    publishUnreadMessages('conversations', 4)
    publishUnreadMessages('local/bot', 2)
  })
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(12, false)
  const calls = setUnreadDockBadgeCount.mock.calls.length
  act(() => {
    publishActivityUnreadProjection(projectionOf(6))
    publishUnreadMessages('local/bot', 2)
    window.dispatchEvent(new Event('focus'))
  })
  expect(setUnreadDockBadgeCount).toHaveBeenCalledTimes(calls)
  act(() =>
    useAppStore.setState({
      settings: { ...settings, notifications: { ...settings.notifications, dockUnreadBadge: true } }
    })
  )
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(12, true)
  act(() => publishActivityUnreadProjection(projectionOf(0)))
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(6, true)
  act(() => {
    publishUnreadMessages('conversations', 0)
    publishUnreadMessages('local/bot', 0)
  })
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(0, true)
})

it("counts no row pill on its own: a legacy group's completed turns are Activity's, never a message", () => {
  const setUnreadDockBadgeCount = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('api', { app: { setUnreadDockBadgeCount } })
  useAppStore.setState({ settings: createGlobalSettingsFixture() })
  render(<UnreadDockBadgeSync />)
  const calls = setUnreadDockBadgeCount.mock.calls.length
  act(() => {
    publishMessageCount('local/legacy-group', 3)
    publishMessageCount('local/bot', 2)
  })
  expect(setUnreadDockBadgeCount).toHaveBeenCalledTimes(calls)
  expect(setUnreadDockBadgeCount).toHaveBeenLastCalledWith(0, false)
})
