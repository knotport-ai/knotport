import { clearExpectedRendererReload } from '../main-window/main-window-lifecycle-flags'
import { mainProcessState } from '../main-process-state'
import { cancelProcessQuit } from './process-quit-request'

/** A window kept its unsaved work, so the app stays open and nothing about this quit may outlive it. */
export function recoverFromCancelledQuit(): void {
  mainProcessState.isQuitting = false
  clearExpectedRendererReload()
  cancelProcessQuit()
}
