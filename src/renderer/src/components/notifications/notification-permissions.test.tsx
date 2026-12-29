// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NotificationDeliveryProbeResult } from '../../../../shared/notifications/notification-settings-types'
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

it('shows the last answer at once on coming back, and keeps the card while asking again', async () => {
  const answers: ((probe: NotificationDeliveryProbeResult) => void)[] = []
  vi.stubGlobal('api', {
    notifications: {
      probeDelivery: () =>
        new Promise<NotificationDeliveryProbeResult>((resolve) => answers.push(resolve)),
      getPermissionStatus: async () => ({ platform: 'darwin', supported: true, requested: true })
    }
  })
  const first = render(<Permission />)
  await waitFor(() => expect(answers).toHaveLength(1))
  await act(async () => answers[0]({ state: 'unknown', authoritative: true }))
  first.unmount()

  const screen = render(<Permission />)
  const card = screen.container.querySelector('[data-mac-notification-permission]')
  expect(card?.getAttribute('data-mac-notification-permission')).toBe('unknown')
  const ask = screen.getByRole('button', { name: 'Request permission' })
  fireEvent.click(ask)
  await waitFor(() =>
    expect(card?.getAttribute('data-mac-notification-permission')).toBe('checking')
  )
  expect(ask.isConnected).toBe(true)
  expect(ask.getAttribute('aria-busy')).toBe('true')
  await act(async () => answers.at(-1)?.({ state: 'delivered', authoritative: true }))
  expect(card?.getAttribute('data-mac-notification-permission')).toBe('granted')
  expect(screen.queryByRole('button', { name: 'Request permission' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Open System Settings' })).toBeTruthy()
})

it('forgets a remembered answer once notifications are not supported', async () => {
  let supported = true
  const statuses: (() => void)[] = []
  vi.stubGlobal('api', {
    notifications: {
      probeDelivery: async () => ({ state: 'delivered', authoritative: true }),
      getPermissionStatus: () =>
        new Promise((resolve) => {
          const status = { platform: 'darwin', supported, requested: true }
          statuses.push(() => resolve(status))
        })
    }
  })
  const answerStatus = (index: number) => act(async () => statuses[index]?.())
  const first = render(<Permission />)
  await answerStatus(0)
  expect(first.getByText('Notifications are enabled')).toBeTruthy()
  first.unmount()

  supported = false
  const second = render(<Permission />)
  expect(second.getByText('Notifications are enabled')).toBeTruthy()
  supported = true
  fireEvent(window, new Event('focus'))
  // A question that a newer one replaced decides nothing.
  await answerStatus(1)
  expect(second.getByText('Notifications are enabled')).toBeTruthy()
  supported = false
  fireEvent(window, new Event('focus'))
  await answerStatus(3)
  expect(second.container.childElementCount).toBe(0)
  second.unmount()

  const third = render(<Permission />)
  expect(third.container.childElementCount).toBe(0)
})

it('cancels pending permission retries when disabled or unmounted', async () => {
  vi.useFakeTimers()
  try {
    const getPermissionStatus = vi.fn().mockResolvedValue({ platform: 'darwin', supported: true })
    vi.stubGlobal('api', {
      notifications: {
        getPermissionStatus,
        probeDelivery: async () => ({ state: 'awaiting-decision', authoritative: true })
      }
    })
    const hook = renderHook((enabled) => useMacNotificationPermissionState(enabled, false), {
      initialProps: true
    })
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    await advance(0)
    expect(hook.result.current[0]).toBe('pending')
    await advance(2500)
    expect(getPermissionStatus).toHaveBeenCalledTimes(2)
    hook.rerender(false)
    await advance(2500)
    expect(getPermissionStatus).toHaveBeenCalledTimes(2)
    hook.rerender(true)
    await advance(0)
    expect(getPermissionStatus).toHaveBeenCalledTimes(3)
    hook.unmount()
    await advance(2500)
    expect(getPermissionStatus).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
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
