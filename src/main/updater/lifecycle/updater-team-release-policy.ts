import { app } from 'electron'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { AUTO_UPDATE_RETRY_INTERVAL_MS } from './updater-state'
import { UpdaterCheckState } from './updater-check-state'
import {
  managesUpdates,
  teamAllowsUpdate,
  type TeamUpdatePolicy
} from '../releases/updater-release-policy'
import { getGenericUpdateFeedOptions } from '../updater-generic-feed-options'

export abstract class UpdaterTeamReleasePolicy extends UpdaterCheckState {
  protected configureTeamReleaseChannel(
    team: TeamUpdatePolicy | undefined,
    includePrerelease: boolean
  ): void {
    const managed = Boolean(team?.updateChannel || team?.minimumVersion || team?.forceUpdates)
    if (managed || this.teamControlledPrerelease) {
      this.getAutoUpdater().allowPrerelease = includePrerelease
      this.teamControlledPrerelease = managed
    }
  }

  protected pinTeamApprovedReleaseFeed(
    url: string,
    policy: TeamUpdatePolicy | undefined,
    tags: readonly string[]
  ): void {
    this.teamUpdateApproval = { policy, tags }
    this.getAutoUpdater().setFeedURL(getGenericUpdateFeedOptions(url))
  }

  protected allowsCurrentTeamUpdate(version: string): boolean {
    const routine = this.activeUpdateSource === 'release' && !this.isPinnedBuildActive
    const policy = this.getTeamUpdatePolicy?.()
    return teamAllowsUpdate(policy, this.teamUpdateApproval, app.getVersion(), version, routine)
  }

  protected holdUpdateForTeamPolicy(version: string, scheduleRetry = true): boolean {
    if (this.allowsCurrentTeamUpdate(version)) {
      return false
    }
    if (this.autoUpdater) {
      this.autoUpdater.autoInstallOnAppQuit = false
    }
    this.finishActiveUpdateCheckAttempt()
    this.clearBackgroundCheckLaunchPending()
    this.clearAvailableUpdateContext()
    this.restoreReleaseUpdateSource()
    this.sendStatus({ state: 'error', ...updaterCodedMessage('teamUpdatePolicy') })
    if (scheduleRetry) {
      this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_RETRY_INTERVAL_MS)
    }
    return true
  }

  protected shouldDeferTeamMacStaging(): boolean {
    return process.platform === 'darwin' && managesUpdates(this.getTeamUpdatePolicy?.())
  }

  // Keep these ZIPs on the local feed until the final install policy check passes.
  protected isMacStagingDeferredToInstall(): boolean {
    return (
      process.platform === 'darwin' &&
      (this.publicMacRelease !== null ||
        this.macTeamDownloadDeferred ||
        this.updateInstallMode === 'supervised-headless-serve')
    )
  }

  protected shouldAcceptDownloadedUpdate(version: string, obsolete: boolean): boolean {
    // MacUpdater reads this flag after it emits update-downloaded, before handing the ZIP to Squirrel.
    if (this.shouldDeferTeamMacStaging()) {
      this.macTeamDownloadDeferred = true
    }
    if (this.autoUpdater && this.isMacStagingDeferredToInstall()) {
      this.autoUpdater.autoInstallOnAppQuit = false
    }
    return !obsolete && !this.holdUpdateForTeamPolicy(version)
  }
}
