import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'

/** What to show when macOS has not finished preparing the update in time. */
export function macStagingTimeout(
  version: string,
  timeoutMs: number,
  trigger: string,
  retryable = true
): UpdateStatus {
  recordUpdaterLifecycle(
    'macos_staging_timeout',
    { version, timeoutMs, trigger, retryable },
    { level: 'warn' }
  )
  if (!retryable) {
    return {
      state: 'error',
      message:
        'macOS is still preparing the update. Knotport keeps serving and installs it once ready. Restart the Knotport service if staging stalls.',
      version,
      retryable
    }
  }
  return {
    state: 'error',
    version,
    failurePhase: 'download',
    retryAction: 'install',
    ...updaterCodedMessage('macStagingTimeout')
  }
}
