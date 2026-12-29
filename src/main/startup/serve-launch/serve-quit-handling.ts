import { isQuittingForUpdate } from '../../updater/updater-service-slot'
import { quitFromUserCommand } from '../main-window/main-window-actions'
import { quitProcess } from '../quit/process-quit-request'
import { registerQuitSignalHandlers } from '../quit/quit-signal-handlers'
import { installServeNativeQuitGuard } from './serve-native-quit-guard'

/** Register after ready to reclaim Node signals from Electron native handling; signals terminate serve while user Quit closes desktop windows (#15537). */
export function installServeQuitHandling(): void {
  // Retry app.quit for every signal: renderer beforeunload may have vetoed the previous attempt.
  registerQuitSignalHandlers(process, quitProcess)
  installServeNativeQuitGuard({
    platform: process.platform,
    isQuittingForUpdate,
    closeDesktopWindows: quitFromUserCommand
  })
}
