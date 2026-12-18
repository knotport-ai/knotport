import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

const SETTINGS_IMPORT_CHANNELS = [
  'settings:previewGhosttyImport',
  'settings:previewKittyImport',
  'settings:previewWarpThemeImport'
] as const

export function registerLazySettingsImportHandlers(store: Store): void {
  for (const channel of SETTINGS_IMPORT_CHANNELS) {
    ipcMain.removeHandler(channel)
  }
  registerLazyIpcHandleGroup(SETTINGS_IMPORT_CHANNELS, async (ipc) => {
    const { registerSettingsImportHandlers } = await import('./settings-import-handlers')
    registerSettingsImportHandlers(store, ipc)
  })
}
