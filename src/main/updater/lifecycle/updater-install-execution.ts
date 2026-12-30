import { app, autoUpdater as nativeUpdater } from 'electron'
import { releaseSessionsForInstaller } from './updater-installer-session-release'
import { withUpdaterSpan } from '../../observability/instrumentation'
import { runWithLaunchPath } from '../../startup/shell-environment/hydrate-shell-path'
import {
  markMacQuitAndInstallInFlight,
  isMacInstallerReady,
  setMacInstallPreflightInProgress
} from '../mac-install/updater-mac-install'
import { macStagingTimeout } from '../mac-install/mac-staging-timeout'
import { getMacUpdateRunningInstances } from '../mac-install/macos-update-running-instances'
import { commitServeSupervisorPark } from './serve-supervisor-install-park'
import { armUpdateInstallExitWatchdog } from '../update-install-exit-watchdog'
import { getLinuxPackageType } from '../linux-package/linux-update-package-type'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { requestServeUpdateHandoff, failServeUpdateHandoff } from '../serve-update-handoff'
import { UpdaterMacInstallPreflight } from '../mac-install/updater-mac-install-preflight'
import { MAC_DEFERRED_STAGING_TIMEOUT_MS, type UpdateInstallTrigger } from './updater-state'
import { requiresTeamRelease } from '../releases/updater-release-policy'

function recordPostCommitCleanupFailure(error: unknown): void {
  recordUpdaterLifecycle(
    'post_commit_cleanup_failed',
    { errorType: error instanceof Error ? error.name : typeof error },
    {
      level: 'warn',
      message: 'Update install cleanup failed after commit; install already applied'
    }
  )
}

export abstract class UpdaterInstallExecution extends UpdaterMacInstallPreflight {
  protected isRequiredTeamUpdate(version: string): boolean {
    return (
      requiresTeamRelease(this.getTeamUpdatePolicy?.(), app.getVersion(), version) &&
      this.allowsCurrentTeamUpdate(version)
    )
  }

  protected async performQuitAndInstall(
    trigger: UpdateInstallTrigger,
    isCurrentTeamRestart?: () => boolean
  ): Promise<void> {
    if (this.quitAndInstallInProgress) {
      recordUpdaterLifecycle('quit_and_install_ignored', { reason: 'already-in-progress' })
      return
    }

    if (this.pendingQuitAndInstallTimer) {
      clearTimeout(this.pendingQuitAndInstallTimer)
      this.pendingQuitAndInstallTimer = null
    }

    const pendingVersion = this.getPendingInstallVersion()
    const canProceed = (): boolean => {
      if (isCurrentTeamRestart && !isCurrentTeamRestart()) {
        this.cancelAutomaticInstall(pendingVersion)
        this.sendToMainWindow('updater:quitAndInstallAborted')
        return false
      }
      return this.canProceedWithInstall(pendingVersion, trigger)
    }
    if (this.deferHeadlessServeInstall('install', pendingVersion)) {
      return
    }
    if (this.refuseLinuxPackageInstall(getLinuxPackageType(), pendingVersion)) {
      return
    }
    if (!canProceed()) {
      return
    }
    this.finishActiveUpdateCheckAttempt()
    this.clearBackgroundCheckLaunchPending()
    this.quitAndInstallInProgress = true

    // Block activate before any work so the old bundle cannot reopen during ShipIt replacement.
    this.quittingForUpdate = true
    let preparingProfile = false
    const ended = this.installEnd.signal

    try {
      this.sendStatus(
        { state: 'downloaded', version: pendingVersion, installing: true },
        { force: true }
      )
      if (!(await this.preflightMacInstall(pendingVersion))) {
        return
      }
      if (ended.aborted) {
        return
      }
      markMacQuitAndInstallInFlight()
      await withUpdaterSpan({ stage: 'install' }, async (span) => {
        span.setAttribute('updater.version', pendingVersion || 'unknown')
        span.setAttribute('updater.platform', process.platform)
        const macInstallerReady = process.platform === 'darwin' ? isMacInstallerReady() : true
        span.setAttribute('updater.macosInstallerReady', macInstallerReady)
        recordUpdaterLifecycle('quit_and_install_started', {
          version: pendingVersion || null,
          trigger,
          macInstallerReady
        })
        span.addEvent('pre_quit_cleanup_start')
        preparingProfile = true
        await this.runBeforeUpdateQuitCleanup()
        preparingProfile = false
        span.addEvent('pre_quit_cleanup_done')
        if (ended.aborted) {
          return
        }
        if (trigger !== 'manual' && !(await this.prepareWindowsForInstall(pendingVersion))) {
          return
        }
        if (!canProceed() || !(await this.pinInstallArchive(pendingVersion))) {
          return
        }
        await commitServeSupervisorPark(() => getMacUpdateRunningInstances())
        // Recovery may have cleared the handoff; never invoke installation afterward.
        if (ended.aborted || !canProceed()) {
          return
        }
        const dropInstallHandoff = await this.recordInstallHandoff(pendingVersion)
        // Anything may have changed while that was written, and the native call follows at once.
        if (ended.aborted || !canProceed()) {
          await dropInstallHandoff()
          return
        }
        recordUpdaterLifecycle('quit_and_install_invoking_native', {
          version: pendingVersion || null
        })
        if (
          this.updateInstallMode === 'supervised-headless-serve' &&
          !requestServeUpdateHandoff(pendingVersion)
        ) {
          recordUpdaterLifecycle(
            'headless_serve_handoff_failed',
            { version: pendingVersion || null },
            {
              level: 'warn',
              message: 'Could not persist supervised serve update handoff'
            }
          )
          this.sendErrorStatus(
            'Could not prepare the supervised server restart. Knotport remains running.',
            true
          )
          this.resetQuitForUpdateState()
          // Mark the span failed; returning alone would trace an aborted handoff as success.
          span.fail('Could not persist the supervised serve update handoff')
          return
        }

        // Mark before native invoke so synchronous errors can recover; pre-native errors cannot.
        setMacInstallPreflightInProgress(false)
        this.quitAndInstallNativeInvoked = true
        // Calling MacUpdater.quitAndInstall before readiness registers a permanent native
        // listener. Stage its localhost feed first so a failed attempt cannot quit on retry.
        if (this.isMacStagingDeferredToInstall() && !isMacInstallerReady()) {
          // The active install now owns the feed, including synchronous native failures.
          this.macStagingReservations.begin(pendingVersion, nativeUpdater.getFeedURL?.())
          this.macInstallerStagingVersion = null
          this.macDeferredStagingTimer = setTimeout(() => {
            this.macDeferredStagingTimer = null
            const interactive = this.updateInstallMode === 'interactive'
            if (interactive) {
              this.interruptMacStaging(pendingVersion)
            }
            this.sendInstallFailureStatus(
              macStagingTimeout(
                pendingVersion,
                MAC_DEFERRED_STAGING_TIMEOUT_MS,
                trigger,
                interactive
              )
            )
          }, MAC_DEFERRED_STAGING_TIMEOUT_MS)
          span.addEvent('awaiting_squirrel_staging')
          runWithLaunchPath(() => nativeUpdater.checkForUpdates())
          return
        }

        // Invoke before destroying PTYs/close guards so synchronous failure leaves the app usable.
        const supervisorOwnsRelaunch = this.updateInstallMode === 'supervised-headless-serve'
        const silent = trigger !== 'manual' || supervisorOwnsRelaunch
        runWithLaunchPath(() =>
          this.getAutoUpdater().quitAndInstall(silent, !supervisorOwnsRelaunch)
        )
        span.addEvent('native_quit_and_install_invoked')

        // Synchronous error dispatch may already have cleared the handoff; skip destructive prep.
        if (!this.quitAndInstallInProgress) {
          // Recovery set currentStatus; mark the span failed rather than return traced success.
          span.fail(
            this.currentStatus.state === 'error'
              ? this.currentStatus.message
              : 'quitAndInstall returned without invoking the installer'
          )
          return
        }

        const windowCount = releaseSessionsForInstaller()
        span.addEvent('local_pty_kill_all')
        span.addEvent('window_close_listeners_removed', { windowCount })

        // Keep activate blocked after commit; unstaged macOS installs remain recoverable on late native errors.
        if (process.platform !== 'darwin' || isMacInstallerReady()) {
          this.commitInFlightInstall()
        }
      })
    } catch (error) {
      // Past commit the installer is waiting for this process to exit; keep the handoff and watchdog intact.
      if (this.updateInstallCommitted) {
        recordPostCommitCleanupFailure(error)
        return
      }
      if (ended.aborted) {
        return
      }
      if (preparingProfile) {
        this.keepHeldExitOpen('save-failed')
      }
      const quitAndInstallNativeInvokedBeforeReset = this.quitAndInstallNativeInvoked
      failServeUpdateHandoff('Could not invoke the native updater.')
      this.resetQuitForUpdateState()
      recordUpdaterLifecycle(
        'quit_and_install_failed',
        { errorType: error instanceof Error ? error.name : typeof error },
        {
          level: 'warn',
          message: 'Could not start update install'
        }
      )
      if (preparingProfile && pendingVersion) {
        this.sendInstallFailureStatus({
          state: 'error',
          version: pendingVersion,
          ...(this.canInstallOnNormalQuit(pendingVersion) ? { installOnQuit: true } : {}),
          retryAction: 'install',
          message: this.withInstallFailureCause('Could not prepare the session for restart.', error)
        })
        return
      }
      this.sendInstallFailureStatus({
        state: 'error',
        // A synchronous throw carries the same installer text the 'error' event would have.
        message: quitAndInstallNativeInvokedBeforeReset
          ? this.withInstallFailureCause(this.getPreCommitInstallFailureMessage(), error)
          : 'Could not restart to install the update. Quit and reopen Knotport, then try again.'
      })
    } finally {
      // However it stopped, an install that never reached the installer holds nothing afterwards.
      if (!ended.aborted && !this.quitAndInstallNativeInvoked) {
        this.resetQuitForUpdateState()
      }
    }
  }

  /** MacUpdater registered its readiness listener before ours, so it can now quit immediately. */
  protected commitStagedMacInstall(): void {
    this.clearMacDeferredStagingTimer()
    if (!this.canCommitStagedMacInstall()) {
      return
    }
    try {
      const relaunch = this.updateInstallMode === 'interactive'
      runWithLaunchPath(() => this.getAutoUpdater().quitAndInstall(true, relaunch))
    } catch (error) {
      this.handleQuitAndInstallFailure(error)
      return
    }
    if (!this.quitAndInstallInProgress) {
      return
    }
    this.commitInFlightInstall()
    recordUpdaterLifecycle('macos_deferred_staging_committed', {
      version: this.getPendingInstallVersion() || null
    })
    try {
      releaseSessionsForInstaller()
    } catch (error) {
      recordPostCommitCleanupFailure(error)
    }
  }

  // Only Squirrel errors end staging; unrelated background-check errors must leave it active.
  protected failMacStaging(error: unknown): void {
    if (this.isAwaitingMacStaging()) {
      this.handleQuitAndInstallFailure(error)
    }
  }

  protected commitInFlightInstall(): void {
    if (!this.quitAndInstallInProgress || this.updateInstallCommitted) {
      return
    }
    this.updateInstallCommitted = true
    // After commit, wedged shutdown strands the installer waiting for this process (#4438); arm an exit watchdog.
    armUpdateInstallExitWatchdog()
  }

  // Recover only between native invoke and commit; clearing quittingForUpdate afterward could reopen the old bundle mid-install.
  protected handleQuitAndInstallFailure(error?: unknown): boolean {
    if (
      !this.quitAndInstallInProgress ||
      !this.quitAndInstallNativeInvoked ||
      this.updateInstallCommitted
    ) {
      return false
    }
    failServeUpdateHandoff('The native updater rejected the install request.')
    this.resetQuitForUpdateState()
    recordUpdaterLifecycle(
      'quit_and_install_failed_via_event',
      { errorType: error instanceof Error ? error.name : typeof error },
      {
        level: 'warn',
        message: 'Update install could not start; recovered app state'
      }
    )
    this.sendInstallFailureStatus({
      state: 'error',
      message: this.withInstallFailureCause(this.getPreCommitInstallFailureMessage(), error)
    })
    return true
  }
}
