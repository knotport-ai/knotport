import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcHandleListener } from '../lazy-ipc-handle-group'
import { registerDeveloperPermissionHandlers } from './developer-permissions'

const { openExternal } = vi.hoisted(() => ({
  openExternal: vi.fn<(url: string) => Promise<void>>()
}))

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  shell: { openExternal },
  systemPreferences: {}
}))

const handlers = new Map<string, IpcHandleListener>()

async function openSettings(args: unknown): Promise<void> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler never reads its event.
  await handlers.get('developerPermissions:openSettings')?.(undefined as never, args)
}

function runOn(platform: NodeJS.Platform): void {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
}

beforeEach(() => {
  openExternal.mockReset().mockResolvedValue(undefined)
  registerDeveloperPermissionHandlers({
    handle: (channel, listener) => void handlers.set(channel, listener)
  })
  runOn('darwin')
})

afterEach(() => vi.restoreAllMocks())

describe('developerPermissions:openSettings', () => {
  it.each([
    ['dictation', 'x-apple.systempreferences:com.apple.Keyboard-Settings.extension?Dictation'],
    [
      'speech-recognition',
      'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition'
    ],
    ['microphone', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'],
    ['usb', 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension']
  ])('opens the %s pane', async (id, url) => {
    await openSettings({ id })
    expect(openExternal.mock.calls).toEqual([[url]])
  })

  it('falls back to the older Keyboard pane when the new link is refused', async () => {
    openExternal.mockRejectedValueOnce(new Error('no handler'))
    await openSettings({ id: 'dictation' })
    expect(openExternal).toHaveBeenLastCalledWith(
      'x-apple.systempreferences:com.apple.preference.keyboard?Dictation'
    )
  })

  it('reports a pane that no link could open', async () => {
    openExternal.mockRejectedValue(new Error('no handler'))
    await expect(openSettings({ id: 'dictation' })).rejects.toThrow('no handler')
    expect(openExternal).toHaveBeenCalledTimes(2)
  })

  it.each([
    [{ id: 'https://example.com' }],
    [{ id: 'x-apple.systempreferences:com.apple.preference.security' }],
    [{ id: 'file:///Applications' }],
    [{ id: 'constructor' }],
    [{ id: '__proto__' }],
    [{ id: ['dictation'] }],
    [{ url: 'https://example.com' }],
    [undefined]
  ])('opens nothing for %j', async (args) => {
    await expect(openSettings(args)).rejects.toThrow('Unknown System Settings pane.')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('does nothing away from macOS', async () => {
    runOn('win32')
    await openSettings({ id: 'dictation' })
    expect(openExternal).not.toHaveBeenCalled()
  })
})
