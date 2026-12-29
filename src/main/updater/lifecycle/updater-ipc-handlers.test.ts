import { expect, it, vi } from 'vitest'
import { updaterApi } from '../../../preload/api/updater/updater-bridge'
import { registerUpdaterHandlers } from './updater-ipc-handlers'

const updater = vi.hoisted(() => ({ restartNow: vi.fn<(wait: unknown) => void>() }))

vi.mock('electron', () => {
  const handlers = new Map<string, (event: object, ...args: unknown[]) => unknown>()
  return {
    app: {},
    ipcMain: { handle: handlers.set.bind(handlers), removeHandler: () => {} },
    ipcRenderer: {
      invoke: async (channel: string, ...args: unknown[]) => handlers.get(channel)?.({}, ...args)
    }
  }
})
vi.mock('../../../preload/renderer/restart/renderer-restart-wiring', () => ({
  prepareAndInvokeUpdaterInstall: async () => {}
}))
vi.mock('../../../preload/renderer/renderer-runtime', () => ({
  awaitBeforeUnloadCheckpoint: async () => {},
  updaterQuitAbortRelay: {}
}))
vi.mock('../../ipc/ui', () => ({
  isTrustedUIRenderer: () => true,
  isTrustedUIRendererMainFrame: () => true
}))
vi.mock('../../runtime/hosts/management/update-restart-impact', () => ({
  readUpdateRestartImpact: () => ({ chats: [], terminalPtyIds: [] })
}))
vi.mock('../updater-service-slot', () => ({
  getLoadedUpdateStatus: () => ({ state: 'idle' }),
  loadUpdaterService: async () => updater
}))
vi.mock('./main-window-updater', () => ({ ensureAutoUpdaterConfigured: async () => {} }))

it('tells main which wait and version Restart now was offered for', async () => {
  registerUpdaterHandlers()
  const wait = { id: 'shown', version: '0.1.11' }
  await updaterApi.restartNow(wait)
  expect(updater.restartNow).toHaveBeenCalledExactlyOnceWith(wait)
})
