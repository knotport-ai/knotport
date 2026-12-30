import { isMacInstallerReady } from '../mac-install/updater-mac-install'
import { PublicInstallGate } from './public-install-gate'
import { PublicUpdateRestart } from './public-update-restart'
import { readPublicRestartBlockers } from './automatic-install-blocking-work'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { verifiedPublicDownload, type DownloadedArchive } from './public-verified-download'
import { quitTeardownStartGate } from '../../startup/quit/quit-teardown-start-gate'
import type { UpdateInstallTrigger } from './updater-state'
import type { UpdateDownloadedEvent } from 'electron-updater'
import type { UpdateRestartWait } from '../../../shared/updater/update-status-types'
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'

export abstract class PublicRestartController extends PublicInstallGate {
  private readonly publicUpdateRestart = new PublicUpdateRestart(
    () => this.hasRestartBlockingWork(true),
    (version, waitId) => this.isRestartPending(version, waitId),
    ({ id, version }) =>
      this.sendStatus({
        state: 'downloaded',
        version,
        automaticInstallHeld: true,
        restartWhenIdle: true,
        restartWaitId: id
      }),
    () => this.quitAndInstall('public-update')
  )

  protected getAgentStatuses: (() => readonly AgentStatusIpcPayload[]) | null = null
  private downloadedArchive: DownloadedArchive | null = null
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

  /** The published status is still the one a restart to this version left: with its wait, or none yet. */
  private isRestartPending(version: string, waitId: string | undefined): boolean {
    const status = this.currentStatus
    return (
      status.state === 'downloaded' &&
      !status.installing &&
      status.version === version &&
      status.restartWaitId === waitId
    )
  }

  /**
   * Stops running work for the restart that `wait` names. A click that arrives once that wait is
   * over, in a newer one, or while an install or a quit already prepares, must not cover work nobody
   * was asked about, so it does nothing.
   */
  restartNow(wait: UpdateRestartWait | undefined): void {
    if (
      !wait ||
      wait.version !== this.getPendingInstallVersion() ||
      !this.publicUpdateRestart.isWaiting(wait) ||
      !this.isRestartPending(wait.version, wait.id)
    ) {
      return
    }
    this.publicUpdateRestart.cancel()
    recordUpdaterLifecycle('public_restart_now_requested', { version: wait.version })
    this.quitAndInstall('public-update-now')
  }

  /** Returns false when nothing verified can install yet, or running work holds the restart. */
  protected acceptPublicInstall(version: string, trigger: UpdateInstallTrigger): boolean {
    if (trigger === 'manual') {
      // Main owns the public flow's checkpoint, after all live work has finished.
      this.sendToMainWindow('updater:quitAndInstallAborted')
    }
    if (
      !this.publicMacRelease ||
      this.verifiedPublicDownload?.version !== version ||
      !this.hasInstallableDownloadedVersion() ||
      // A restart still waiting for work must not reopen an app that is already quitting.
      quitTeardownStartGate.hasStarted()
    ) {
      return false
    }
    if (trigger === 'public-update-exit') {
      return !this.hasRestartBlockingWork(true)
    }
    this.requestPublicRestart()
    if (trigger !== 'public-update-now' && this.hasRestartBlockingWork(true)) {
      this.deferPublicUpdateRestart(version)
      return false
    }
    return true
  }

  protected deferPublicUpdateRestart(version: string): void {
    // A status that says the restart waits also offers Restart now, which has to name the wait it ends.
    if (!this.publicUpdateRestart.request(version)) {
      this.sendStatus({ state: 'downloaded', version })
    }
  }

  /** Someone asked for the restart, so a background download now follows the same wait and Cancel. */
  protected requestPublicRestart(): void {
    this.automaticDownloadVersion = null
    if (this.pendingPublicDownload) {
      this.pendingPublicDownload = {
        ...this.pendingPublicDownload,
        downloadIntent: 'explicit-restart'
      }
    }
    if (this.verifiedPublicDownload) {
      this.verifiedPublicDownload = {
        ...this.verifiedPublicDownload,
        downloadIntent: 'explicit-restart'
      }
    }
  }

  /** The library downloads for the manifest it holds, which need not be the approved one. */
  protected noteDownloadedArchive(info: UpdateDownloadedEvent): void {
    this.downloadedArchive = {
      version: info.version,
      digest: info.files?.[0]?.sha512 ?? null,
      file: info.downloadedFile
    }
  }

  /** Drops an archive nobody approved and requires a fresh manifest before the next attempt. */
  protected abstract refuseDownloadedArchive(version: string): void

  /** Records a verified archive once. Only a download someone asked to restart for schedules one. */
  protected acceptPublicDownload(version: string): boolean {
    const release = this.publicMacRelease
    if (release?.version !== version) {
      return false
    }
    const pending = this.pendingPublicDownload
    this.pendingPublicDownload = null
    if (pending?.version !== version) {
      // A late or repeated completion asks for nothing.
      return true
    }
    const download = verifiedPublicDownload(pending, this.downloadedArchive, release.origin)
    this.downloadedArchive = null
    if (!download) {
      this.refuseDownloadedArchive(version)
      return true
    }
    this.verifiedPublicDownload = download
    const { file: _file, ...identity } = download
    recordUpdaterLifecycle('public_download_verified', identity)
    if (download.downloadIntent === 'background') {
      this.publishBackgroundDownload(version)
    } else if (download.downloadIntent === 'explicit') {
      this.sendStatus({ state: 'downloaded', version })
    } else {
      this.deferPublicUpdateRestart(version)
    }
    return true
  }

  /** Stays ready, without a restart of its own, until Knotport quits or someone restarts it. */
  protected publishBackgroundDownload(version: string): void {
    this.sendStatus({ state: 'downloaded', version })
  }

  protected handleRepeatedMacDownload(version: string): boolean {
    // Only the first verified ZIP schedules a restart. A duplicate or late native event cannot.
    if (this.interruptedMacStaging !== version) {
      return this.verifiedPublicDownload?.version === version
    }
    if (isMacInstallerReady(version)) {
      this.interruptedMacStaging = null
      this.publicUpdateRestart.cancel()
      this.clearMacDeferredStagingTimer()
      this.sendStatus({ state: 'downloaded', version })
    }
    return true
  }

  /**
   * Takes back a restart that has not begun: one waiting for running work, or asked for along with
   * a download. The download still finishes and stays ready.
   */
  protected withdrawPublicRestart(): void {
    this.downloadAfterCheck = false
    this.publicUpdateRestart.cancel()
    const status = this.currentStatus
    if (status.state === 'downloaded' && status.restartWhenIdle) {
      this.sendStatus({ state: 'downloaded', version: status.version })
    } else if (
      status.state === 'downloading' &&
      this.pendingPublicDownload?.downloadIntent === 'explicit-restart'
    ) {
      this.withdrawDownloadRestart(this.pendingPublicDownload.version)
    }
  }

  /** The archive still finishes, but restarts nothing. */
  private withdrawDownloadRestart(version: string): void {
    const background = this.isAutomaticDownloadAndInstallEnabled()
    this.pendingPublicDownload = this.pendingPublicDownload && {
      ...this.pendingPublicDownload,
      downloadIntent: background ? 'background' : 'explicit'
    }
    this.automaticDownloadVersion = background ? version : null
    recordUpdaterLifecycle('public_download_restart_withdrawn', { version, background })
    this.sendStatus(this.currentStatus)
  }

  cancelPublicUpdateRestart(): void {
    this.withdrawPublicRestart()
    const version = this.verifiedPublicDownload?.version
    if (version && this.interruptedMacStaging === version && this.macDeferredStagingTimer) {
      this.clearMacDeferredStagingTimer()
      this.sendStatus({ state: 'downloaded', version })
      return
    }
    if (version && this.publicMacRelease?.version === version && this.isAwaitingMacStaging()) {
      this.keepHeldExitOpen('cancelled')
      this.interruptMacStaging(version)
      this.sendStatus({ state: 'downloaded', version })
      return
    }
    // Still checking and saving, or already refusing the archive, which leaves no download to name.
    // Once Squirrel has the update nothing can take it back.
    if (
      (this.quitAndInstallInProgress || this.pendingQuitAndInstallTimer) &&
      !this.quitAndInstallNativeInvoked
    ) {
      this.cancelPreparingInstall(this.getPendingInstallVersion())
    }
  }
}
