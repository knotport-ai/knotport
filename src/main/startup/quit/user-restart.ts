import { installPublicUpdateOnRestart } from '../../updater/updater-service-slot'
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
