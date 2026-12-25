import { app } from 'electron'
import { installPublicUpdateOnRestart } from '../../updater/updater-service-slot'
import { destroySystemTray } from '../../tray/system-tray'
import { announceRuntimeRelaunch, relaunchApp, runBeforeRelaunchCleanup } from './app-relaunch'
import { quitProcess } from './process-quit-request'

/** Help > Restart Knotport. */
export async function restartFromUserCommand(
  onBeforeRelaunch?: () => void | Promise<void>
): Promise<void> {
  const restart = async (): Promise<void> => {
    await runBeforeRelaunchCleanup(onBeforeRelaunch)
    await announceRuntimeRelaunch()
    // Delay teardown so the renderer can paint Restarting after cleanup.
    setTimeout(() => {
      relaunchApp('admin-restart')
      // Normal quit flushes daemon checkpoints and telemetry.
      quitProcess()
    }, 150)
  }
  // A plain relaunch would reopen the old version and drop a downloaded update.
  if (!installPublicUpdateOnRestart(() => void restart())) {
    await restart()
  }
}

/** A restart the renderer asks for: a settings change, or recovery from a failed startup. */
export async function relaunchFromRendererRequest(
  cleanup: {
    onBeforeRelaunch?: () => void | Promise<void>
    /** Runs only on the plain relaunch, whose app.exit(0) skips will-quit. */
    onBeforeRelaunchExit?: () => void | Promise<void>
  } = {}
): Promise<void> {
  const relaunch = async (): Promise<void> => {
    await runBeforeRelaunchCleanup(cleanup.onBeforeRelaunch)
    await announceRuntimeRelaunch()
    await runBeforeRelaunchCleanup(cleanup.onBeforeRelaunchExit)
    // Delay teardown so the renderer can paint Restarting after cleanup.
    setTimeout(() => {
      // app.exit skips before-quit; remove the Windows tray to avoid a stale icon.
      destroySystemTray()
      relaunchApp('renderer-request')
      app.exit(0)
    }, 150)
  }
  // app.exit skips the quit that installs a downloaded update, so the update restarts the app instead.
  if (!installPublicUpdateOnRestart(() => void relaunch())) {
    await relaunch()
  }
}
