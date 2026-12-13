// @protected-copy scope=file
import { spawnProcess } from '@knotport/process-host'
import { userInfo } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { app, dialog } from 'electron'
import { prepareEarlyMainUiLanguage, translateMain } from '../i18n/main-i18n'
import { attachmentUnavailable } from '../core-desktop/mac-desktop-attachment-client'
import {
  macDesktopRootProtectedFile,
  verifyProtectedMacRelease
} from '../core-desktop/mac-desktop-connected-peer'
import { ensureOwnedPrivateDirAsync } from '../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { OPEN_ENROLLED_WINDOW_ARG, RUN_ENROLLED_OWNER_ARG } from './desktop-process-launch'
import { stageEnrolledMacDesktopWindow } from './mac-desktop-enrolled-launch'
import {
  readMacDesktopInstallationEnrollment,
  type MacDesktopInstallationEnrollment
} from './mac-desktop-installation-enrollment'
import { rememberMacDesktopOwnerEnrollment } from './mac-desktop-owner-admission'
import {
  readPackagedPreviewMetadata,
  type MacFixedAcceptanceRole
} from './profile-startup/packaged-preview-identity'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import {
  pinMacDesktopProfileBeforeReady,
  requireDesktopPreReady
} from './desktop-process-readiness'
import { initializeBrowserProcessUserAgent } from '../browser/identity/browser-process-user-agent'
import { DEFAULT_BROWSER_USER_AGENT_MODE } from '../../shared/browser/identity/browser-user-agent-mode'

async function verifyFixedRelease(
  {
    executable,
    release
  }: Pick<MacDesktopInstallationEnrollment['policy']['original'], 'executable' | 'release'>,
  acceptance?: MacFixedAcceptanceRole
): Promise<boolean> {
  const executables = dirname(executable)
  const contents = dirname(executables)
  const bundle = dirname(contents)
  const archive = join(contents, 'Resources', 'app.asar')
  if (
    basename(executables) !== 'MacOS' ||
    basename(contents) !== 'Contents' ||
    !bundle.endsWith('.app') ||
    !(await macDesktopRootProtectedFile(archive)) ||
    !(await verifyProtectedMacRelease(executable, release)) ||
    !(await verifyProtectedMacRelease(executable, release, bundle))
  ) {
    return false
  }
  const metadata = readPackagedPreviewMetadata(archive)
  return (
    metadata.macFixedEntry &&
    (!acceptance ||
      (metadata.macFixedAcceptance === acceptance && metadata.appId === release.identifier))
  )
}

async function startOriginal(
  enrollment: MacDesktopInstallationEnrollment,
  signal: AbortSignal,
  acceptance?: MacFixedAcceptanceRole
): Promise<void> {
  const { original } = enrollment.policy
  signal.throwIfAborted()
  if (!(await verifyFixedRelease(original, acceptance)) || !(await enrollment.verify())) {
    throw attachmentUnavailable()
  }
  signal.throwIfAborted()
  return startFixedProcess(original.executable, [RUN_ENROLLED_OWNER_ARG], true)
}

function startFixedProcess(executable: string, args: string[], background: boolean): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const started = spawnProcess({
      program: executable,
      args,
      detached: true,
      stdio: 'ignore',
      env: { PATH: '/usr/bin:/bin', ...(background && { KNOTPORT_BACKGROUND_LAUNCH: '1' }) }
    })
    started.once('error', reject)
    started.once('spawn', () => {
      started.unref()
      resolve()
    })
  })
}

type ConnectPresentation = () => Promise<void>

export async function prepareMacDesktopFixedEntry(
  args: readonly string[],
  deadline: AbortSignal
): Promise<ConnectPresentation | undefined> {
  if (process.platform !== 'darwin' || !app.isPackaged) {
    throw attachmentUnavailable()
  }
  const { macFixedEntry, macSecondaryWindow, macFixedAcceptance } = readPackagedPreviewMetadata(
    app.getAppPath()
  )
  if (
    !macFixedEntry ||
    (macFixedAcceptance && (macFixedAcceptance === 'preview') !== macSecondaryWindow)
  ) {
    throw attachmentUnavailable()
  }
  const ownerStart = args[0] === RUN_ENROLLED_OWNER_ARG
  const windowStart = args[0] === OPEN_ENROLLED_WINDOW_ARG
  const ordinary = !macSecondaryWindow && !ownerStart && !windowStart
  if (
    ordinary &&
    (args.includes(RUN_ENROLLED_OWNER_ARG) || args.includes(OPEN_ENROLLED_WINDOW_ARG))
  ) {
    throw attachmentUnavailable()
  }
  if (args.some((argument) => argument === '--serve' || argument.startsWith('--serve-'))) {
    if (macFixedAcceptance) {
      throw attachmentUnavailable()
    }
    if (ordinary) {
      return
    }
  }
  const enrollment = await readMacDesktopInstallationEnrollment().catch((error: unknown) => {
    if (macFixedAcceptance || !ordinary) {
      throw error
    }
    return null
  })
  if (!enrollment) {
    deadline.throwIfAborted()
    requireDesktopPreReady()
    return
  }
  try {
    deadline.throwIfAborted()
    return await prepareEnrolledDesktop(
      enrollment,
      args,
      { macSecondaryWindow, ordinary, ownerStart, windowStart, macFixedAcceptance },
      deadline
    )
  } catch (error) {
    enrollment.close()
    throw error
  }
}

async function prepareEnrolledDesktop(
  enrollment: MacDesktopInstallationEnrollment,
  args: readonly string[],
  role: {
    macSecondaryWindow: boolean
    ordinary: boolean
    ownerStart: boolean
    windowStart: boolean
    macFixedAcceptance?: MacFixedAcceptanceRole
  },
  deadline: AbortSignal
): Promise<ConnectPresentation | undefined> {
  const { macSecondaryWindow, ordinary, ownerStart, windowStart, macFixedAcceptance } = role
  const { original, uid, windows } = enrollment.policy
  const requireCurrent = () => {
    deadline.throwIfAborted()
    if (!enrollment.stillEnrolled()) {
      throw attachmentUnavailable()
    }
    requireDesktopPreReady()
  }
  if (ordinary || ownerStart) {
    if (
      (ownerStart && args.length !== 1) ||
      macSecondaryWindow ||
      Object.keys(process.env).some((key) => key.startsWith('KNOTPORT_CLOUD_')) ||
      process.execPath !== original.executable ||
      !(await verifyFixedRelease(original, macFixedAcceptance)) ||
      !(await enrollment.verify())
    ) {
      throw attachmentUnavailable()
    }
    requireCurrent()
    pinMacDesktopProfileBeforeReady(original.userDataPath)
    app.once('will-quit', enrollment.close)
    rememberMacDesktopOwnerEnrollment(enrollment)
    if (ownerStart) {
      process.argv.push('--serve', '--serve-no-pairing', '--serve-bind=127.0.0.1')
    }
    return
  }
  const candidates = windows.filter(
    ({ executable, secondarySignIn }) =>
      executable === process.execPath && Boolean(secondarySignIn) === macSecondaryWindow
  )
  const selected = windowStart
    ? args.length === 2 &&
      candidates.find(({ slot }) => args[1] === `--knotport-window-slot=${slot}`)
    : (candidates.find((window) => 'primaryJoin' in window && window.primaryJoin) ?? candidates[0])
  if (
    !selected ||
    process.execPath !== selected.executable ||
    !(await verifyFixedRelease(selected, macFixedAcceptance)) ||
    !(await enrollment.verify())
  ) {
    throw attachmentUnavailable()
  }
  requireCurrent()
  const presentationRoot = join(
    userInfo().homedir,
    'Library',
    'Application Support',
    'Knotport Attached Windows'
  )
  const presentationProfile = join(presentationRoot, selected.slot)
  await ensureOwnedPrivateDirAsync(presentationRoot, uid)
  requireCurrent()
  await ensureOwnedPrivateDirAsync(presentationProfile, uid)
  requireCurrent()
  pinMacDesktopProfileBeforeReady(presentationProfile)
  // The presentation shell has no access to the owner's browser identity preferences.
  initializeBrowserProcessUserAgent(DEFAULT_BROWSER_USER_AGENT_MODE)
  app.once('will-quit', enrollment.close)
  if (!app.requestSingleInstanceLock()) {
    throw attachmentUnavailable()
  }
  const primaryJoin = 'primaryJoin' in selected ? selected.primaryJoin : undefined
  const another = primaryJoin
    ? candidates.find((window) => 'browserApproved' in window && !window.primaryJoin)
    : undefined
  const target = {
    release: original.release,
    verifier: selected.verifier,
    endpoint: enrollment.endpoint(selected.slot),
    sourceId: original.sourceId,
    hostKeyId: original.hostKeyId
  }
  const connect = () =>
    stageEnrolledMacDesktopWindow({
      primaryJoin,
      openAnotherAccountWindow: another
        ? async () => {
            if (
              isBackgroundLaunch() ||
              !(await verifyFixedRelease(another, macFixedAcceptance)) ||
              !(await enrollment.verify())
            ) {
              throw attachmentUnavailable()
            }
            await startFixedProcess(
              another.executable,
              [OPEN_ENROLLED_WINDOW_ARG, `--knotport-window-slot=${another.slot}`],
              false
            )
          }
        : undefined,
      confirmSignIn: macSecondaryWindow
        ? async () => {
            if (isBackgroundLaunch()) {
              return false
            }
            await app.whenReady()
            await prepareEarlyMainUiLanguage()
            const { response } = await dialog.showMessageBox({
              type: 'question',
              message: translateMain('startupAttachment.signIn', 'Sign in to Knotport'),
              detail: translateMain(
                'startupAttachment.signInDetail',
                'Continue in your browser to connect this window to the local Bot runtime.'
              ),
              buttons: [
                translateMain('startupAttachment.continue', 'Continue'),
                translateMain('common.cancel', 'Cancel')
              ],
              defaultId: 0,
              cancelId: 1
            })
            return response === 0
          }
        : undefined,
      currentEnrollment: () => (enrollment.stillEnrolled() ? target : null),
      verifyEnrollment: enrollment.verify,
      onWithdrawal: enrollment.onWithdraw,
      startOriginal: (_, signal) =>
        startOriginal(enrollment, signal, macFixedAcceptance ? 'original' : undefined)
    })
  return async () => {
    try {
      if (
        !enrollment.stillEnrolled() ||
        app.getPath('userData') !== presentationProfile ||
        app.getPath('sessionData') !== presentationProfile
      ) {
        throw attachmentUnavailable()
      }
      await connect()
    } catch (error) {
      enrollment.close()
      throw error
    }
  }
}
