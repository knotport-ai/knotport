import {
  isMacInstallerReady,
  setMacInstallPreflightInProgress
} from '../mac-install/updater-mac-install'
import { UpdaterRequiredRestart } from './updater-required-restart'
import { PublicUpdateRestart } from './public-update-restart'
import { readPublicRestartBlockers } from './automatic-install-blocking-work'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import type { UpdateInstallTrigger } from './updater-state'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'

export abstract class PublicRestartController extends UpdaterRequiredRestart {
  private readonly publicUpdateRestart = new PublicUpdateRestart(
    () => this.hasRestartBlockingWork(true),
    (version) => {
      if (
        this.currentStatus.state !== 'downloaded' ||
        !this.currentStatus.restartWhenIdle ||
        this.currentStatus.version !== version
      ) {
        this.publicUpdateRestart.cancel()
        return
      }
      this.sendStatus({ ...this.currentStatus, automaticInstallHeld: true, restartWhenIdle: true })
    },
    (version) => {
      if (
        this.currentStatus.state === 'downloaded' &&
        this.currentStatus.restartWhenIdle &&
        this.currentStatus.version === version
      ) {
        this.quitAndInstall('public-update')
      }
    }
  )

  protected getAgentStatuses: (() => readonly AgentStatusIpcPayload[]) | null = null
  private loggedBlockers = ''

  protected hasPublicRestartBlockers(): boolean {
    const blockers = readPublicRestartBlockers(this.getAgentStatuses?.() ?? [])
    const waiting = Object.values(blockers).some((count) => count > 0)
    // The wait polls every few seconds; log when it starts and when its reasons change.
    const key = waiting ? JSON.stringify(blockers) : ''
    if (waiting && key !== this.loggedBlockers) {
      recordUpdaterLifecycle('public_restart_waiting', {
        version: this.getPendingInstallVersion() || null,
        ...blockers
      })
    }
    this.loggedBlockers = key
    return waiting
  }

  /** Ends the wait for running work. Returns false when the install under way takes over the request. */
  protected acceptRestartNow(): boolean {
    const version = this.getPendingInstallVersion()
    if (!version || this.publicMacDownloadVerifiedVersion !== version) {
      return false
    }
    this.publicUpdateRestart.cancel()
    recordUpdaterLifecycle('public_restart_now_requested', { version })
    if (!this.pendingQuitAndInstallTimer && !this.quitAndInstallInProgress) {
      return true
    }
    this.restartNowVersion = version
    return false
  }

  /** Returns false when nothing verified can install yet, or running work holds the restart. */
  protected acceptPublicInstall(version: string, trigger: UpdateInstallTrigger): boolean {
    if (trigger === 'manual') {
      // Main owns the public flow's checkpoint, after all live work has finished.
      this.sendToMainWindow('updater:quitAndInstallAborted')
    }
    if (
      !this.publicMacRelease ||
      this.publicMacDownloadVerifiedVersion !== version ||
      !this.hasInstallableDownloadedVersion()
    ) {
      return false
    }
    if (trigger !== 'public-update-now' && this.hasRestartBlockingWork(true)) {
      this.deferPublicUpdateRestart(version)
      return false
    }
    return true
  }

  protected deferPublicUpdateRestart(version: string): void {
    this.sendStatus({ state: 'downloaded', version, restartWhenIdle: true })
    this.publicUpdateRestart.request(version)
  }

  protected startPublicDownloadRestart(version: string): boolean {
    if (this.publicMacRelease?.version !== version) {
      return false
    }
    this.publicMacDownloadVerifiedVersion = version
    this.deferPublicUpdateRestart(version)
    return true
  }

  protected handleRepeatedMacDownload(version: string): boolean {
    // Only the first verified ZIP schedules a restart. A duplicate or late native event cannot.
    if (this.interruptedMacStaging !== version) {
      return this.publicMacDownloadVerifiedVersion === version
    }
    if (isMacInstallerReady(version)) {
      this.interruptedMacStaging = null
      this.publicUpdateRestart.cancel()
      this.clearMacDeferredStagingTimer()
      this.sendStatus({ state: 'downloaded', version })
    }
    return true
  }

  cancelPublicUpdateRestart(): void {
    const version = this.publicMacDownloadVerifiedVersion
    if (version && this.interruptedMacStaging === version && this.macDeferredStagingTimer) {
      this.clearMacDeferredStagingTimer()
      this.sendStatus({ state: 'downloaded', version })
      return
    }
    if (version && this.publicMacRelease?.version === version && this.isAwaitingMacStaging()) {
      this.interruptMacStaging(version)
      this.sendStatus({ state: 'downloaded', version })
      return
    }
    if (
      this.currentStatus.state !== 'downloaded' ||
      !this.currentStatus.restartWhenIdle ||
      this.quitAndInstallInProgress
    ) {
      return
    }
    this.publicUpdateRestart.cancel()
    this.restartNowVersion = null
    if (this.pendingQuitAndInstallTimer) {
      clearTimeout(this.pendingQuitAndInstallTimer)
      this.pendingQuitAndInstallTimer = null
      setMacInstallPreflightInProgress(false)
    }
    this.sendStatus({ state: 'downloaded', version: this.currentStatus.version })
  }
}
