import type { PreloadApi } from '../../../../../preload/api-types'
import { noopUnsubscribe } from '../web-storage'
import type { TauriMenuActionPayload, TauriTransport } from '../tauri-transport'

export function createTauriUiMenuAndEditOverrides(
  tauriTransport: TauriTransport | null
): Partial<PreloadApi['ui']> {
  if (!tauriTransport) {
    return {}
  }

  const listenMenuAction = (menuId: string, callback: () => void): (() => void) =>
    tauriTransport.events.listen<TauriMenuActionPayload>('ui:menuAction', (payload) => {
      if (payload?.id === menuId) {
        callback()
      }
    })

  // Wire macOS App menu "Check for Updates..." to the Tauri updater directly.
  tauriTransport.events.listen<TauriMenuActionPayload>('ui:menuAction', (payload) => {
    if (payload?.id === 'menu.checkForUpdates') {
      void tauriTransport.updater.check().catch(() => undefined)
    }
  })

  return {
    performNativePaste: (options) => {
      const mode = options?.mode === 'paste-and-match-style' ? 'paste-and-match-style' : 'paste'
      void tauriTransport.clipboard.performNativeEditAction(mode).catch(() => {
        document.execCommand?.('paste')
      })
    },
    performNativeSelectionAction: (action) => {
      void tauriTransport.clipboard.performNativeEditAction(action).catch(() => {
        document.execCommand?.(action === 'copy' ? 'copy' : 'selectAll')
      })
    },
    onAppMenuPaste: (callback) => tauriTransport.events.listen('ui:appMenuPaste', () => callback()),
    onAppMenuSelectionAction: (callback) =>
      tauriTransport.events.listen<'copy' | 'select-all'>('ui:appMenuSelectionAction', (action) => {
        if (action === 'copy' || action === 'select-all') {
          callback(action)
        }
      }),
    onOpenSettings: (callback) => listenMenuAction('menu.settings', callback),
    onQuitAndStopAllSessions: (callback) =>
      listenMenuAction('quit-and-stop-all-sessions', callback),
    onOpenFeatureTour: (callback) => listenMenuAction('menu.quickTips', callback),
    onOpenCrashReport: (callback) => listenMenuAction('menu.reportCrash', callback),
    onToggleLeftSidebar: (callback) => listenMenuAction('menu.toggleLeftSidebar', callback),
    onToggleRightSidebar: (callback) => listenMenuAction('menu.toggleRightSidebar', callback),
    onToggleWorktreePalette: (callback) => listenMenuAction('menu.openWorktreePalette', callback),
    onOpenNewWorkspace: (callback) => listenMenuAction('menu.newWorkspace', callback),
    onCloseActiveTab: (callback) => listenMenuAction('menu.closeTab', callback),
    onToggleStatusBar: (callback) => listenMenuAction('menu.appearance.statusBarVisible', callback),
    onEditableContextPaste: () => noopUnsubscribe
  }
}
