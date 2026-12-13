import { app, dialog } from 'electron'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { prepareEarlyMainUiLanguage, translateMain } from '../i18n/main-i18n'
import { formatProfileStateStartupFailure } from '../persistence/profile-state/startup/profile-state-startup-failure'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { mainProcessState as state } from './main-process-state'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../shared/app-lifecycle/launch/single-instance-exit-code'
import {
  acquireDesktopProfileInstanceLock,
  macLocalRuntimeOwnerDirectory
} from './profile-startup/desktop-profile-instance-lock'
import { CANONICAL_BOT_HOST_KEY_ENV } from '../bots/shared-groups/bot-directory-sync-switch'
import { enrolledMacDesktopOwner } from './mac-desktop-owner-admission'
import { acquireMacDesktopProfileLocks } from './profile-startup/desktop-profile-lock-worker'

let releaseMacLocks: (() => Promise<void>) | undefined

export function releaseMacDesktopProfileLocks(): Promise<void> | undefined {
  const release = releaseMacLocks
  releaseMacLocks = undefined
  return release?.()
}

/** False when knotportd holds the profile; unlike a second desktop, nothing else would say why. */
export function acquireDesktopProfileLockOrExplain(
  userDataPath: string
): boolean | Promise<boolean> {
  const canonicalBotHost = process.env[CANONICAL_BOT_HOST_KEY_ENV] !== undefined
  if (canonicalBotHost && process.platform === 'darwin' && app.isPackaged) {
    throw new Error('The packaged local runtime requires an original installation enrollment.')
  }
  const enrolled = enrolledMacDesktopOwner()
  if (
    enrolled &&
    (!enrolled.stillEnrolled() || userDataPath !== enrolled.policy.original.userDataPath)
  ) {
    throw new Error('The original desktop enrollment no longer authorizes this profile.')
  }
  if ((canonicalBotHost || enrolled) && process.platform === 'darwin') {
    const appData =
      !enrolled && process.env.KNOTPORT_E2E_USER_DATA_DIR
        ? app.getPath('home')
        : join(userInfo().homedir, 'Library', 'Application Support')
    return acquireMacDesktopProfileLocks(
      { profilePath: userDataPath, ownerDirectory: macLocalRuntimeOwnerDirectory(appData) },
      () => app.exit(1)
    ).then(
      async (release) => {
        if (
          enrolled &&
          (!enrolled.stillEnrolled() ||
            userDataPath !== app.getPath('userData') ||
            userDataPath !== app.getPath('sessionData'))
        ) {
          await release()
          throw new Error('The original desktop enrollment changed during lock acquisition.')
        }
        releaseMacLocks = release
        return true
      },
      (error: unknown) => {
        handleMainProcessPreflightFailure(error, SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE)
        return false
      }
    )
  }
  const profileLock = acquireDesktopProfileInstanceLock(userDataPath)
  if (
    profileLock.state === 'held' ||
    (profileLock.state === 'unavailable' && (canonicalBotHost || enrolled))
  ) {
    handleMainProcessPreflightFailure(
      new Error(
        profileLock.state === 'held'
          ? profileLock.message
          : 'Could not acquire exclusive access to the local runtime profile.'
      ),
      SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
    )
    return false
  }
  return true
}

/** Ends a failed preflight without showing a Linux dialog before Electron is ready. */
export function handleMainProcessPreflightFailure(error: unknown, exitCode = 1): void {
  const shouldShowDialog = !state.isServeMode && !isBackgroundLaunch()
  state.desktopActivationGate = null
  const admission = state.profileStateAdmission
  state.profileStateAdmission = undefined
  try {
    admission?.release()
  } catch (releaseError) {
    console.warn('[startup] Could not release profile state admission:', releaseError)
  }

  const showDialogAndExit = (): void => {
    try {
      // Built here so Linux reads the system-language catalog loaded after ready.
      const message =
        formatProfileStateStartupFailure(error, translateMain) ??
        (error instanceof Error ? error.message : String(error))
      dialog.showErrorBox(
        translateMain('startupFailure.title', 'Knotport could not start'),
        message
      )
    } catch (dialogError) {
      console.warn('[startup] Could not show startup failure:', dialogError)
    } finally {
      app.exit(exitCode)
    }
  }
  const finish = () => {
    if (process.platform === 'linux' && shouldShowDialog) {
      try {
        void app
          .whenReady()
          .then(prepareEarlyMainUiLanguage)
          .then(showDialogAndExit, () => app.exit(exitCode))
      } catch {
        app.exit(exitCode)
      }
    } else if (shouldShowDialog) {
      // Why: pre-ready exit must stay synchronous, so this can't await the lazily loaded catalog.
      showDialogAndExit()
    } else {
      app.exit(exitCode)
    }
  }
  const release = releaseMacDesktopProfileLocks()
  if (release) {
    void release.then(finish, finish)
  } else {
    finish()
  }
}
