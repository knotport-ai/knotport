import { app } from 'electron'
import { quitTeardownStartGate } from './quit-teardown-start-gate'

// Kept until a window cancels the quit: will-quit's second pass and a deferred updater quit re-enter before-quit.
let processQuitRequested = false
let relaunchAfterWindows: (() => Promise<void>) | null = null
let finalExit = new AbortController()
let continuingQuit = false

/** Aborts when anything asks Knotport to leave for good after this call. */
export function finalExitSignal(): AbortSignal {
  return finalExit.signal
}

/** Mark process-level signal/supervisor/relaunch quit; an unmarked macOS serve quit only closes desktop windows. */
export function quitProcess(): void {
  markProcessQuitRequested()
  app.quit()
}

/**
 * A process quit that opens the app again. Electron cannot take an app.relaunch back, so `relaunch`
 * runs once every window has closed, when no save prompt can cancel the quit any more.
 */
export function quitProcessToRelaunch(relaunch: () => Promise<void>): void {
  processQuitRequested = true
  relaunchAfterWindows = relaunch
  if (quitTeardownStartGate.hasStarted()) {
    void commitProcessQuit()
  }
  continueQuit()
}

/** Goes on with a quit already asked for, which Electron forgets while a window asks about unsaved work. */
export function continueQuit(): void {
  continuingQuit = true
  try {
    app.quit()
  } finally {
    continuingQuit = false
  }
}

/** The process ends for good, whatever an update or a restart still waits for. */
export function markProcessQuitRequested(): void {
  processQuitRequested = true
  leaveForGood()
}

/**
 * For every before-quit. Cmd+Q, the Dock, a logout and a signal that Electron handles itself only
 * show up there, so any quit that does not go on with an earlier one ends the restarts before it.
 */
export function noteQuitAsked(): void {
  if (!continuingQuit) {
    leaveForGood()
  }
}

/** A restart still preparing, or asking about unsaved work, must neither open the app again nor quit it. */
function leaveForGood(): void {
  relaunchAfterWindows = null
  finalExit.abort()
  finalExit = new AbortController()
}

export function isProcessQuitRequested(): boolean {
  return processQuitRequested
}

/** Every window has closed, so the app is certain to exit. Resolves once it is set to open again, if it is. */
export async function commitProcessQuit(): Promise<void> {
  const relaunch = relaunchAfterWindows
  relaunchAfterWindows = null
  await relaunch?.()
}

/** The app stays open after all. A later quit is judged on its own and opens nothing again. */
export function cancelProcessQuit(): void {
  processQuitRequested = false
  relaunchAfterWindows = null
}
