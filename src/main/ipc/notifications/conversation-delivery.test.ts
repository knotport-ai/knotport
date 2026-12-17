import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { ConversationIdSchema } from '../../../shared/conversations/chat-view'
import { getDefaultSettings } from '../../../shared/knotport-profiles/constants'
import { getTrustedUIRendererWindow } from '../ui'
import { Store } from '../../persistence/loading-store/store'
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

const { send, reveal, shown } = vi.hoisted(() => ({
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
    BrowserWindow: class {
      webContents = { send, mainFrame: {} }
      isDestroyed = () => false
    },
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
vi.mock('../ui', () => ({ getTrustedUIRendererWindow: vi.fn() }))
vi.mock('../../persistence/loading-store/store', () => ({
  Store: class {
    getSettings: Store['getSettings'] = () => getDefaultSettings('fixture')
  }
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

function noticeTarget(account: string, conversation: string): ConversationNoticeTarget {
  return {
    accountId: AccountIdSchema.parse(account),
    conversationId: ConversationIdSchema.parse(conversation)
  }
}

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
  const win = new BrowserWindow()
  vi.mocked(getTrustedUIRendererWindow).mockReturnValue(win)
  flushConversationOpens(win.webContents.mainFrame)
  const target = noticeTarget('account', '0193a5e0-7c4b-7000-8a10-112233445566')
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
  registerNotificationSoundHandlers(new Store(), {
    handle: (channel, handler) => {
      handlers.set(channel, handler)
    }
  })
  const resolve = handlers.get('notifications:resolveSoundPath')!
  const sender = new BrowserWindow().webContents
  const event: IpcMainInvokeEvent = {
    type: 'frame',
    frameId: 1,
    processId: 1,
    sender,
    senderFrame: sender.mainFrame,
    preventDefault: vi.fn(),
    defaultPrevented: false
  }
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
  const target = noticeTarget('viewer', '0193a5e0-7c4b-7000-8a10-112233445567')
  const renderer = vi.mocked(getTrustedUIRendererWindow)
  const original = new BrowserWindow()
  renderer.mockReturnValue(original)
  flushConversationOpens(original.webContents.mainFrame)
  try {
    await deliverNativeNotification(
      { source: 'conversation', conversation: { target, title: 'Zoe', preview: 'Hello' } },
      { title: 'Zoe', body: 'Hello' },
      getDefaultNotificationSettings()
    )
    const notification = shown.mock.calls.at(-1)![0]
    vi.advanceTimersByTime(600_000)
    renderer.mockReturnValue(null)
    notification.emit('click')
    expect(send).not.toHaveBeenCalled()
    notification.emit('close')
    const replacement = new BrowserWindow()
    renderer.mockReturnValue(replacement)
    flushConversationOpens()
    expect(send).not.toHaveBeenCalled()
    flushConversationOpens(replacement.webContents.mainFrame)
    flushConversationOpens()
    expect(send).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith(CONVERSATION_NOTICE_OPEN, target)
  } finally {
    renderer.mockReset()
    vi.useRealTimers()
  }
})
