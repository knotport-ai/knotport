// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultNotificationSettings } from '../../../../shared/notifications/notification-settings-defaults'
import { NotificationSoundSection } from '../settings/notifications/NotificationSoundSection'
import { getNotificationSoundOptions } from './notification-sound-options'
import {
  MacNotificationPermissionCard,
  resolveMacNotificationPermissionState,
  useMacNotificationPermissionState
} from './mac-notification-permission-card'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Permission(): React.JSX.Element {
  const [state, , request] = useMacNotificationPermissionState(true, false)
  return <MacNotificationPermissionCard state={state} onRequest={request} />
}

it('distinguishes native authorization from an inconclusive probe', () => {
  expect(resolveMacNotificationPermissionState({ state: 'blocked', authoritative: false })).toBe(
    'unknown'
  )
  expect(
    resolveMacNotificationPermissionState({ state: 'awaiting-decision', authoritative: true })
  ).toBe('pending')
  expect(resolveMacNotificationPermissionState({ state: 'blocked', authoritative: true })).toBe(
    'denied'
  )
  expect(resolveMacNotificationPermissionState({ state: 'delivered', authoritative: true })).toBe(
    'granted'
  )
})

it('requests permission on demand and rechecks silently on returning from Settings', async () => {
  const probeDelivery = vi
    .fn()
    .mockResolvedValueOnce({ state: 'unknown', authoritative: true })
    .mockResolvedValueOnce({ state: 'blocked', authoritative: true })
    .mockResolvedValue({ state: 'delivered', authoritative: true })
  const openSystemSettings = vi.fn()
  vi.stubGlobal('api', {
    notifications: {
      probeDelivery,
      openSystemSettings,
      getPermissionStatus: async () => ({ platform: 'darwin', supported: true, requested: false })
    }
  })
  const screen = render(<Permission />)
  fireEvent.click(await screen.findByText('Request permission'))
  expect(probeDelivery).toHaveBeenNthCalledWith(1, { observeOnly: true })
  await screen.findByText('Notifications are off in macOS')
  expect(probeDelivery).toHaveBeenNthCalledWith(2, { force: true })
  fireEvent.click(screen.getByText('Open System Settings'))
  expect(openSystemSettings).toHaveBeenCalledOnce()
  fireEvent(window, new Event('focus'))
  await screen.findByText('Notifications are enabled')
  expect(probeDelivery).toHaveBeenLastCalledWith({ observeOnly: true })
})

it('previews Harbor Pluck locally at draft volume without a permission prompt or a native banner', async () => {
  const settings = getDefaultNotificationSettings()
  expect(settings.customSoundId).toBe('harbor-pluck')
  expect(getNotificationSoundOptions(null).map((o) => o.id)).toEqual(
    expect.arrayContaining(['harbor-pluck', 'none', 'system'])
  )
  const playSound = vi.fn().mockResolvedValue({ played: true })
  const dispatch = vi.fn(),
    probeDelivery = vi.fn()
  vi.stubGlobal('api', { notifications: { playSound, dispatch, probeDelivery } })
  const screen = render(
    <NotificationSoundSection
      notificationSettings={settings}
      notificationsEnabled
      volumeDraft={35}
      onVolumeDraftChange={vi.fn()}
      onVolumeCommit={vi.fn()}
      onUpdateNotificationSettings={vi.fn()}
    />
  )
  fireEvent.click(screen.getByText('Preview'))
  await waitFor(() => expect(playSound).toHaveBeenCalledWith({ force: true, volume: 35 }))
  expect(dispatch).not.toHaveBeenCalled()
  expect(probeDelivery).not.toHaveBeenCalled()
})

it('limits shells without file playback to system or silent and hides Preview', () => {
  vi.stubGlobal('api', { notifications: { supportsSoundFiles: false } })
  const screen = render(
    <NotificationSoundSection
      notificationSettings={getDefaultNotificationSettings()}
      notificationsEnabled
      volumeDraft={65}
      onVolumeDraftChange={vi.fn()}
      onVolumeCommit={vi.fn()}
      onUpdateNotificationSettings={vi.fn()}
    />
  )
  expect(screen.queryByText('Preview')).toBeNull()
  expect(screen.queryByText('Harbor Pluck')).toBeNull()
  expect(screen.getByText('This client supports System Default and Silent only.')).toBeTruthy()
  expect(screen.queryByRole('slider')).toBeNull()
})
