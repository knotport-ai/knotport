import { installFailureMessage } from './updater-install-failure'
import { hasAutomaticInstallBlockingWork } from './automatic-install-blocking-work'
import { saveEditableWindowsForUpdate } from '../../window/renderer-relays/editable-window-saves'
import { wslMoveInstallHold } from './updater-wsl-move-install-hold'
import { app } from 'electron'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'

import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { disarmUpdateInstallExitWatchdog } from '../update-install-exit-watchdog'
import { resetMacInstallState } from '../mac-install/updater-mac-install'
import type {
  LinuxPackageInstallRecovery,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import { compareVersions } from '../releases/updater-fallback'
import {
  PRE_QUIT_CLEANUP_TIMEOUT_MS,
  REQUIRED_PRE_QUIT_CLEANUP_TIMEOUT_MS,
  type UpdateInstallTrigger
} from './updater-state'
import { releaseServeSupervisorPark } from './serve-supervisor-install-park'
import { UpdaterTeamReleasePolicy } from './updater-team-release-policy'

export abstract class UpdaterInstallSupport extends UpdaterTeamReleasePolicy {
  protected getKnownReleaseUrl(): string | undefined {
    return this.availableReleaseUrl ?? undefined
  }

  protected hasInstallableDownloadedVersion(): boolean {
    return (
      this.availableVersion !== null &&
      // Local and pinned builds may intentionally downgrade.
      (this.activeUpdateSource !== 'release' ||
        this.isPinnedBuildActive ||
        compareVersions(this.availableVersion, app.getVersion()) > 0)
    )
  }

  protected getPendingInstallVersion(): string {
    if (this.availableVersion) {
      return this.availableVersion
    }
    if (this.currentStatus.state === 'downloading' || this.currentStatus.state === 'downloaded') {
      return this.currentStatus.version
    }
    if (
      this.currentStatus.state === 'error' &&
      this.currentStatus.recovery?.kind === 'linux-package-install'
    ) {
      return this.currentStatus.recovery.version
    }
    return ''
  }

  protected deferHeadlessServeInstall(phase: 'download' | 'install', version: string): boolean {
    if (this.updateInstallMode !== 'unsupported-headless-serve') {
      return false
    }
    const diagnosticVersion = version || 'unknown'
    if (this.lastInstallDeferralVersion[phase] !== diagnosticVersion) {
      this.lastInstallDeferralVersion[phase] = diagnosticVersion
      recordUpdaterLifecycle(
        'headless_serve_install_deferred',
        { phase, version: version || null },
        {
          level: 'warn',
          message: 'Update install deferred while hosting knotport serve'
        }
      )
    }
    this.sendErrorStatus(
      'This knotport serve process was not started by an update-capable supervisor. Keep it running and update Knotport through its service manager.',
      true
    )
    return true
  }

  protected getCheckFailureKey(message: string, userInitiated?: boolean): string {
    return `${userInitiated ? 'user' : 'auto'}:${message}`
  }

  protected canProceedWithInstall(version: string, trigger: UpdateInstallTrigger): boolean {
    if (
      this.holdUpdateForTeamPolicy(version) ||
      (trigger === 'team-policy' && !this.isRequiredTeamUpdate(version))
    ) {
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
      return false
    }
    const automatic = trigger === 'automatic'
    const publicUpdate = trigger === 'public-update'
    if (
      publicUpdate &&
      (this.publicMacRelease?.version !== version || !this.hasInstallableDownloadedVersion())
    ) {
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
      return false
    }
    if (automatic && !this.isAutomaticDownloadAndInstallEnabled()) {
      this.cancelAutomaticInstall(version)
      return false
    }

    const wslHold = wslMoveInstallHold()
    const waitsForWork = automatic || (publicUpdate && this.restartNowVersion !== version)
    if (!wslHold && !(waitsForWork && this.hasRestartBlockingWork(publicUpdate))) {
      return true
    }

    const leaving = this.isExitInstallHeld()
    this.resetQuitForUpdateState()
    this.sendToMainWindow('updater:quitAndInstallAborted')
    if (!wslHold) {
      if (leaving) {
        // The quit or restart goes on without the update, which stays ready for the next one.
        this.sendStatus({ state: 'downloaded', version }, { force: true })
        return false
      }
      if (publicUpdate) {
        this.deferPublicUpdateRestart(version)
        return false
      }
      // Live sessions deliberately hold the restart; the update stays ready and a later check retries.
      this.sendStatus({ state: 'downloaded', version, automaticInstallHeld: true }, { force: true })
      return false
    }
    recordUpdaterLifecycle(wslHold.lifecycleEvent, { version: version || null })
    this.sendInstallFailureStatus({
      state: 'error',
      version,
      retryAction: 'install',
      message: wslHold.message
    })
    return false
  }

  protected hasRestartBlockingWork(publicUpdate: boolean): boolean {
    return publicUpdate ? this.hasPublicRestartBlockers() : hasAutomaticInstallBlockingWork()
  }

  protected abstract hasPublicRestartBlockers(): boolean
  protected abstract deferPublicUpdateRestart(version: string): void
  /** A quit or restart is waiting for this install and goes on without it when it cannot run. */
  protected abstract isExitInstallHeld(): boolean
  /** Unsaved work or a Cancel keeps the app open instead of letting that quit or restart go on. */
  protected abstract keepHeldExitOpen(reason: 'cancelled' | 'save-failed'): void

  protected abstract isRequiredTeamUpdate(version: string): boolean

  /** Saves every editable window, not just the main one. */
  protected async prepareWindowsForInstall(version: string): Promise<boolean> {
    const ended = this.installEnd.signal
    const result = await saveEditableWindowsForUpdate(
      this.updateInstallMode === 'interactive',
      ended
    )
    if (ended.aborted) {
      return false
    }
    if (result.outcome === 'saved') {
      this.savedWindows = result.windows
      return true
    }
    recordUpdaterLifecycle('install_windows_not_saved', { version, outcome: result.outcome })
    // A window that cannot answer meets the ordinary quit, which bounds it and keeps its prompts.
    const leaving = result.outcome === 'unknown' && this.isExitInstallHeld()
    if (!leaving) {
      this.keepHeldExitOpen('save-failed')
    }
    this.resetQuitForUpdateState()
    if (leaving) {
      this.sendStatus({ state: 'downloaded', version }, { force: true })
      return false
    }
    this.sendInstallFailureStatus({
      state: 'error',
      version,
      retryAction: 'install',
      ...(this.canInstallOnNormalQuit(version) ? { installOnQuit: true } : {}),
      ...updaterCodedMessage('automaticInstallCheckpointFailed')
    })
    return false
  }

  /** Fixes the bytes that will install, once every window is saved. Returns false after giving up. */
  protected async pinInstallArchive(_version: string): Promise<boolean> {
    return true
  }

  /**
   * Runs once every check has passed; the checks are read again before the native handoff. The
   * result takes this attempt's record back, whatever changed while it was being written.
   */
  protected async recordInstallHandoff(_version: string): Promise<() => Promise<void>> {
    return async () => {}
  }

  protected cancelAutomaticInstall(version: string): void {
    this.resetQuitForUpdateState()
    this.sendStatus({ state: 'downloaded', version }, { force: true })
  }

  protected resetQuitForUpdateState(): void {
    if (this.quitAndInstallNativeInvoked) {
      this.verifiedPublicDownload = null
    }
    this.installEnd.abort()
    this.installEnd = new AbortController()
    if (this.pendingQuitAndInstallTimer) {
      clearTimeout(this.pendingQuitAndInstallTimer)
      this.pendingQuitAndInstallTimer = null
    }
    this.savedWindows?.release()
    this.savedWindows = null
    this.restartNowVersion = null
    this.quitAndInstallInProgress = false
    this.quittingForUpdate = false
    this.updateInstallCommitted = false
    this.quitAndInstallNativeInvoked = false
    this.clearMacDeferredStagingTimer()
    disarmUpdateInstallExitWatchdog()
    resetMacInstallState()
    void releaseServeSupervisorPark()
  }

  protected clearMacDeferredStagingTimer(): void {
    if (this.macDeferredStagingTimer) {
      clearTimeout(this.macDeferredStagingTimer)
      this.macDeferredStagingTimer = null
    }
  }

  /** macOS quitting re-stages a Squirrel-rejected update; elsewhere restart is not known to help. */
  protected getPreCommitInstallFailureMessage(): string {
    return process.platform === 'darwin'
      ? 'Could not restart to install the update. Quit and reopen Knotport, then try again.'
      : 'Could not start the update installer. Knotport remains open.'
  }

  /** Force repeated failures through the preload abort relay or identical retries leave the renderer stuck at its restart checkpoint. */
  protected sendInstallFailureStatus(status: UpdateStatus): void {
    this.sendStatus(status.state === 'error' ? { ...status, failurePhase: 'install' } : status, {
      force: true
    })
  }

  protected withInstallFailureCause(baseMessage: string, error: unknown): string {
    return installFailureMessage(baseMessage, error, this.installFailureCauseMaxLength)
  }
  protected isQuitAndInstallHandoffActive(): boolean {
    return this.quitAndInstallInProgress
  }

  protected async runBeforeUpdateQuitCleanup(): Promise<void> {
    if (!this.onBeforeQuitCleanup) {
      return
    }

    const timeoutMs =
      this.onBeforeQuitFailure === 'abort'
        ? REQUIRED_PRE_QUIT_CLEANUP_TIMEOUT_MS
        : PRE_QUIT_CLEANUP_TIMEOUT_MS
    let timeout: ReturnType<typeof setTimeout> | null = null
    const cleanup = Promise.resolve()
      .then(() => this.onBeforeQuitCleanup?.())
      .catch((error) => {
        recordUpdaterLifecycle(
          'pre_quit_cleanup_failed',
          { errorType: error instanceof Error ? error.name : typeof error },
          {
            level: 'warn',
            message:
              this.onBeforeQuitFailure === 'abort'
                ? 'Pre-quit cleanup failed; aborting update install'
                : 'Pre-quit cleanup failed; continuing update install'
          }
        )
        if (this.onBeforeQuitFailure === 'abort') {
          throw error
        }
      })
    const timeoutResult = new Promise<'timeout'>((resolve) => {
      timeout = setTimeout(() => resolve('timeout'), timeoutMs)
    })

    try {
      const result = await Promise.race([cleanup.then(() => 'done' as const), timeoutResult])
      if (result === 'timeout') {
        recordUpdaterLifecycle(
          'pre_quit_cleanup_timeout',
          { timeoutMs },
          {
            level: 'warn',
            message:
              this.onBeforeQuitFailure === 'abort'
                ? `Pre-quit cleanup exceeded ${timeoutMs}ms; aborting update install`
                : `Pre-quit cleanup exceeded ${timeoutMs}ms; continuing update install`
          }
        )
        if (this.onBeforeQuitFailure === 'abort') {
          throw new Error(`Pre-quit cleanup exceeded ${timeoutMs}ms before update install`)
        }
      }
    } finally {
      if (timeout) {
        clearTimeout(timeout)
      }
    }
  }

  protected abstract getActiveLinuxPackageRecovery(): LinuxPackageInstallRecovery | null
}
