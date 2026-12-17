import type { IpcMainInvokeEvent, WebFrameMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { IpcHandleListener } from '../lazy-ipc-handle-group'
import { registerNotificationSoundHandlers } from './notification-sound-ipc'
import { expect, it, vi } from 'vitest'
import { getDefaultNotificationSettings } from '../../../shared/notifications/notification-settings-defaults'
import {
  CONVERSATION_NOTICE_OPEN,
  type ConversationNoticeTarget
} from '../../../shared/notifications/notification-settings-types'
import { deliverNativeNotification, flushConversationOpens } from './native-notification-delivery'
import { getSelectedNotificationSoundPath } from './notification-sound-selection'
import { normalizeNotificationSettings } from '../../persistence/applying-settings/onboarding-normalization'

const { send, reveal, shown, available } = vi.hoisted(() => ({
  available: { value: true, frame: {} as WebFrameMain },
  send: vi.fn(),
  reveal: vi.fn(),
  shown: vi.fn()
}))
// Vitest serves a URL with the query intact. Electron's asset loader supplies the file path.
vi.mock('../../../../resources/notification-sounds/harbor-pluck.mp3?asset', async () => {
  const { resolve } = await import('node:path')
  return { default: resolve('resources/notification-sounds/harbor-pluck.mp3') }
})
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    ipcMain: {},
    app: { focus: vi.fn() },
    Notification: class extends EventEmitter {
      constructor(public options: { silent?: boolean }) {
        super()
      }
    }
  }
})
vi.mock('../../notifications/notification-focus-state', () => ({
  isNotificationFocusActive: async () => true
}))
vi.mock('../ui', () => ({
  getTrustedUIRendererWindow: () =>
    available.value
      ? { isDestroyed: () => false, webContents: { send, mainFrame: available.frame } }
      : null
}))
vi.mock('../../window/activation/focus-existing-window', () => ({ safelyRevealWindow: reveal }))
vi.mock('../../window/activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => false
}))
vi.mock('../../notifications/desktop-notification', () => ({
  showDesktopNotification: shown,
  cancelPendingDesktopNotification: vi.fn(),
  closeDesktopNotification: vi.fn()
}))
vi.mock('./macos-notification-center', () => ({ macosNotificationIdentity: () => ({}) }))
vi.mock('./notification-permission-probe', () => ({ recordNotificationDeliveryOutcome: vi.fn() }))

it('registers the bundled tone and preserves custom and system choices', () => {
  expect(getSelectedNotificationSoundPath(getDefaultNotificationSettings()).path).toContain(
    'harbor-pluck'
  )
  expect(normalizeNotificationSettings({ customSoundId: 'harbor-pluck' }).customSoundId).toBe(
    'harbor-pluck'
  )
  expect(normalizeNotificationSettings({ customSoundId: 'system' }).customSoundId).toBe('system')
  expect(normalizeNotificationSettings({ customSoundPath: '/audio/tone.wav' }).customSoundId).toBe(
    'custom'
  )
})
it.each([
  ['harbor-pluck', true],
  ['none', true],
  ['system', false]
] as const)('routes a %s banner once and controls the OS chime', async (customSoundId, silent) => {
  send.mockClear()
  reveal.mockClear()
  flushConversationOpens(available.frame)
  const target = { accountId: 'account', conversationId: 'chat' } as ConversationNoticeTarget
  const result = await deliverNativeNotification(
    { source: 'conversation', conversation: { target, title: 'Zoe', preview: 'Hello' } },
    { title: 'Zoe', body: 'Hello' },
    { ...getDefaultNotificationSettings(), customSoundId }
  )
  expect(result.delivered).toBe(true)
  const notification = shown.mock.calls.at(-1)![0]
  expect(Boolean(notification.options.silent)).toBe(silent)
  notification.emit('click')
  notification.emit('click')
  expect(reveal).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledWith(CONVERSATION_NOTICE_OPEN, target)
})

it('honors Focus for delivered alerts but allows an explicit local preview', async () => {
  const handlers = new Map<string, IpcHandleListener>()
  const store = {
    getSettings: () => ({ notifications: getDefaultNotificationSettings() })
  } as unknown as Store
  registerNotificationSoundHandlers(store, {
    handle: (channel, handler) => {
      handlers.set(channel, handler)
    }
  })
  const resolve = handlers.get('notifications:resolveSoundPath')!
  const event = {} as IpcMainInvokeEvent
  expect(await resolve(event)).toEqual({ ok: false, reason: 'focus-active' })
  expect(await resolve(event, { force: true })).toMatchObject({
    ok: true,
    path: expect.stringContaining('harbor-pluck')
  })
  expect(await handlers.get('notifications:loadSound')!(event)).toMatchObject({
    ok: true,
    mimeType: 'audio/mpeg',
    data: expect.any(Uint8Array)
  })
})

it('keeps an activated banner through a delayed click and an absent renderer', async () => {
  vi.useFakeTimers()
  send.mockClear()
  const target = { accountId: 'viewer', conversationId: 'dm' } as ConversationNoticeTarget
  try {
    await deliverNativeNotification(
      { source: 'conversation', conversation: { target, title: 'Zoe', preview: 'Hello' } },
      { title: 'Zoe', body: 'Hello' },
      getDefaultNotificationSettings()
    )
    const notification = shown.mock.calls.at(-1)![0]
    vi.advanceTimersByTime(600_000)
    available.value = false
    notification.emit('click')
    expect(send).not.toHaveBeenCalled()
    notification.emit('close')
    available.value = true
    available.frame = {} as WebFrameMain
    flushConversationOpens()
    expect(send).not.toHaveBeenCalled()
    flushConversationOpens(available.frame)
    flushConversationOpens()
    expect(send).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith(CONVERSATION_NOTICE_OPEN, target)
  } finally {
    available.value = true
    vi.useRealTimers()
  }
})
