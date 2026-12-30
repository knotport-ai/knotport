import { app } from 'electron'
import { installPublicUpdateOnRestart } from '../../updater/updater-service-slot'
import { destroySystemTray } from '../../tray/system-tray'
import {
  announceRuntimeRelaunch,
  relaunchApp,
  runBeforeRelaunchCleanup,
  type AppRelaunchReason
} from './app-relaunch'
import { finalExitSignal, quitProcessToRelaunch } from './process-quit-request'
import { REOPEN_DEADLINE_MS, settleWithinMs } from './quit-teardown-deadline'
import { quitTeardownStartGate } from './quit-teardown-start-gate'

type Restart = {
  /** Aborted once anything later asks Knotport to leave for good, which this restart must not touch. */
  ended: AbortSignal
  prepare: () => Promise<void>
  leave: () => void
}

let restarting: { ended: AbortSignal; prepared: Promise<void> } | null = null
let relaunchArmed = false

/**
 * Only for an exit nothing can cancel: an app.relaunch cannot be taken back, and its marker keeps
 * CLI callers waiting. Every app.relaunch opens the app once more, so one is enough.
 */
async function reopenAfterExit(reason: AppRelaunchReason): Promise<void> {
  if (!relaunchArmed) {
    relaunchArmed = true
    relaunchApp(reason)
  }
  await announceRuntimeRelaunch()
}

/** A restart that was ended may still clean up, but answers no later request. */
function preparingRestart(): Promise<void> | null {
  return restarting && !restarting.ended.aborted ? restarting.prepared : null
}

/** Requests that overlap share the first restart. Resolves before the app leaves. */
async function restartOnce({ ended, prepare, leave }: Restart): Promise<void> {
  const preparing = preparingRestart()
  if (preparing) {
    return preparing
  }
  if (ended.aborted) {
    return
  }
  const restart = { ended, prepared: prepare() }
  restarting = restart
  const finish = (): void => {
    if (restarting === restart) {
      restarting = null
    }
  }
  try {
    await restart.prepared
  } catch (error) {
    finish()
    throw error
  }
  // Delay teardown so the renderer can paint Restarting after cleanup.
  setTimeout(() => {
    finish()
    // Whoever cancelled the quit that ended this one keeps the app open.
    if (!ended.aborted) {
      leave()
    }
  }, 150)
}

/** A downloaded update restarts the app itself; `fallback` runs only if it gives up. */
async function restartOrInstall(restart: Restart, fallback: Restart): Promise<void> {
  // A restart already on its way out must not start an install behind it.
  const preparing = preparingRestart()
  if (preparing) {
    return preparing
  }
  // A plain relaunch would reopen the old version and drop a downloaded update.
  if (!installPublicUpdateOnRestart(() => void restartOnce(fallback))) {
    await restartOnce(restart)
  }
}

function quitAndReopen(
  reason: AppRelaunchReason,
  onBeforeRelaunch?: () => void | Promise<void>
): Restart {
  return {
    ended: finalExitSignal(),
    prepare: () => runBeforeRelaunchCleanup(onBeforeRelaunch),
    // Normal quit asks about unsaved work, and flushes daemon checkpoints and telemetry.
    leave: () => quitProcessToRelaunch(() => reopenAfterExit(reason))
  }
}

/** Help > Restart Knotport. */
export function restartFromUserCommand(
  onBeforeRelaunch?: () => void | Promise<void>
): Promise<void> {
  const restart = quitAndReopen('admin-restart', onBeforeRelaunch)
  return restartOrInstall(restart, restart)
}

/** A restart the renderer asks for: a settings change, or recovery from a failed startup. */
export function relaunchFromRendererRequest(
  cleanup: {
    onBeforeRelaunch?: () => void | Promise<void>
    /** Runs only on the plain relaunch, whose app.exit(0) skips will-quit. */
    onBeforeRelaunchExit?: () => void | Promise<void>
  } = {}
): Promise<void> {
  const reason = 'renderer-request'
  // The install that gave up kept windows open for a while, so anything typed since needs a prompt.
  const fallback = quitAndReopen(reason, cleanup.onBeforeRelaunch)
  return restartOrInstall(
    {
      ended: fallback.ended,
      prepare: async () => {
        await fallback.prepare()
        await runBeforeRelaunchCleanup(cleanup.onBeforeRelaunchExit)
      },
      leave: () => {
        void settleWithinMs(reopenAfterExit(reason), REOPEN_DEADLINE_MS).then(() => {
          // A quit already tearing down exits by itself; app.exit would cut its cleanup short.
          if (quitTeardownStartGate.hasStarted()) {
            return
          }
          // app.exit skips before-quit; remove the Windows tray to avoid a stale icon.
          destroySystemTray()
          app.exit(0)
        })
      }
    },
    fallback
  )
}
