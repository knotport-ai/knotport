import { app } from 'electron'
import { mainProcessState as state } from '../main-process-state'
import { continueQuit } from './process-quit-request'
import { shouldQuitWhenAllWindowsClosed } from './window-all-closed-quit-policy'

export function installWindowAllClosedHandler(): void {
  app.on('window-all-closed', () => {
    // Keep serve RPC alive after disposable windows close; re-trigger macOS quit after renderer buffer-capture deferral.
    if (
      !shouldQuitWhenAllWindowsClosed({
        platform: process.platform,
        isQuitting: state.isQuitting,
        isServeMode: state.isServeMode,
        hasOpenedMainWindow: state.hasOpenedMainWindow
      })
    ) {
      return
    }
    if (state.isQuitting) {
      // A restart whose save prompt was confirmed gets here too, and must still open the app again.
      continueQuit()
    } else {
      app.quit()
    }
  })
}
