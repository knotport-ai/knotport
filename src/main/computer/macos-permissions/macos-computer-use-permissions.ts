import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { runProcess } from '@knotport/process-host'
import { assertTeamAllowsComputerUse } from '../computer-team-policy'
import { RuntimeClientError } from '../runtime-client-error'
import {
  COMPUTER_ERROR_CODES,
  COMPUTER_SCREEN_LOCKED_MESSAGE
} from '../../../shared/computer/computer-use-runtime-types'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { readMacosBundleId, resetMacosTccPermission } from '../../macos-permissions/macos-tcc-reset'
import { resolveMacOSComputerUseAppPath } from '../macos-native/macos-native-provider-paths'
import { resolveComputerUseHelperUnavailableReason } from './macos-computer-use-permission-status'
import { computerUsePermissionStatusGate } from './macos-computer-use-permission-status-gate'
import {
  computerUsePermissionNextStep,
  type ComputerUsePermissionId,
  type ComputerUsePermissionResetResult,
  type ComputerUsePermissionSetupResult
} from '../../../shared/computer/computer-use-permissions-types'

const DEFAULT_COMPUTER_USE_BUNDLE_ID = 'ai.knotport.app.computer-use'

const SETUP_DISMISSAL_COOLDOWN_MS = 5_000
let setupHelper: ChildProcess | null = null
let setupCooldownUntil = Number.NEGATIVE_INFINITY
let setupLaunchSequence = 0
// Bumped by reset so opens still waiting on status cannot launch afterwards.
let setupGeneration = 0
let resetInProgress: Promise<ComputerUsePermissionResetResult> | null = null

/** `locale` comes from the desktop caller; CLI opens use the helper's default copy. */
export function openComputerUsePermissions(
  permissionId?: ComputerUsePermissionId,
  options: { locale?: string; skipGranted?: boolean } = {}
): Promise<ComputerUsePermissionSetupResult> {
  return openComputerUsePermissionsAsync(
    permissionId,
    options,
    setupGeneration,
    setupLaunchSequence
  )
}

async function launchSetupHelper(
  helperAppPath: string,
  args: string[],
  launchSequence: number
): Promise<'launched' | 'active' | 'cooldown'> {
  if (setupHelper) {
    return 'active'
  }
  if (launchSequence !== setupLaunchSequence || performance.now() < setupCooldownUntil) {
    return 'cooldown'
  }
  // Own the setup process for its entire lifetime, including dismissal and reset.
  const helper = spawn(permissionHelperExecutable(helperAppPath), args, {
    detached: true,
    stdio: 'ignore'
  })
  setupHelper = helper
  setupLaunchSequence += 1
  const release = (): void => {
    if (setupHelper === helper) {
      setupHelper = null
      setupCooldownUntil = performance.now() + SETUP_DISMISSAL_COOLDOWN_MS
    }
  }
  helper.once('exit', release)
  helper.unref()
  await new Promise<void>((resolve, reject) => {
    helper.once('spawn', resolve)
    helper.once('error', (error) => {
      release()
      reject(
        new RuntimeClientError(
          'accessibility_error',
          `Could not open Computer Use setup: ${error.message}`
        )
      )
    })
  })
  return 'launched'
}

function permissionHelperExecutable(helperAppPath: string): string {
  return join(helperAppPath, 'Contents', 'MacOS', 'knotport-computer-use-macos')
}

async function openComputerUsePermissionsAsync(
  permissionId: ComputerUsePermissionId | undefined,
  { locale, skipGranted }: { locale?: string; skipGranted?: boolean },
  generation: number,
  launchSequence: number
): Promise<ComputerUsePermissionSetupResult> {
  assertTeamAllowsComputerUse()
  if (process.platform !== 'darwin') {
    return {
      platform: process.platform,
      helperAppPath: null,
      permissionId,
      openedSettings: false,
      launchedHelper: false,
      permissions: [
        { id: 'accessibility', status: 'unsupported' },
        { id: 'screenshots', status: 'unsupported' }
      ],
      nextStep: null
    }
  }

  const helperAppPath = resolveMacOSComputerUseAppPath()
  if (!helperAppPath) {
    throw new RuntimeClientError('accessibility_error', 'Knotport Computer Use.app was not found')
  }
  // Wait out a reset before reading status, so this Open never sees pre-reset grants.
  while (resetInProgress) {
    await resetInProgress.catch(() => {})
  }
  assertTeamAllowsComputerUse()
  const status = await computerUsePermissionStatusGate.peek()
  assertTeamAllowsComputerUse()
  if (status.helperUnavailableReason) {
    throw new RuntimeClientError('accessibility_error', status.helperUnavailableReason)
  }
  // Why: behind the lock screen macOS reports Accessibility as untrusted, so setup would open Settings for nothing.
  if (status.sessionLocked) {
    throw new RuntimeClientError(COMPUTER_ERROR_CODES.screen_locked, COMPUTER_SCREEN_LOCKED_MESSAGE)
  }
  const nextStep = computerUsePermissionNextStep(status)
  if (generation !== setupGeneration || isHostShuttingDown()) {
    // An error rather than launchedHelper: false, which clients render as "setup complete".
    throw new RuntimeClientError(
      'accessibility_error',
      'Computer Use setup was cancelled because permissions were reset or Knotport is quitting'
    )
  }

  const alreadyGranted = permissionId
    ? skipGranted === true &&
      status.permissions.some(
        (permission) => permission.id === permissionId && permission.status === 'granted'
      )
    : !nextStep
  if (alreadyGranted) {
    return {
      platform: process.platform,
      helperAppPath,
      permissionId,
      openedSettings: false,
      launchedHelper: false,
      permissions: status.permissions,
      nextStep
    }
  }
  const helperArgs = permissionId ? ['--permission', permissionId] : ['--permissions']
  if (locale) {
    // Why: the helper renders permission copy in the app's UI language.
    helperArgs.push('--locale', locale)
  }
  const launch = await launchSetupHelper(helperAppPath, helperArgs, launchSequence)
  return {
    platform: process.platform,
    helperAppPath,
    permissionId,
    openedSettings: launch === 'launched' && permissionId !== undefined,
    launchedHelper: launch === 'launched',
    ...(launch === 'launched' ? {} : { launchSuppressed: launch }),
    permissions: status.permissions,
    nextStep
  }
}

export function resetComputerUsePermissions(): Promise<ComputerUsePermissionResetResult> {
  // Every click cancels older Opens, including when joining an active reset.
  setupGeneration += 1
  if (resetInProgress) {
    return resetInProgress
  }
  const reset = resetComputerUsePermissionsAsync().finally(() => {
    if (resetInProgress === reset) {
      resetInProgress = null
    }
  })
  resetInProgress = reset
  return reset
}

async function resetComputerUsePermissionsAsync(): Promise<ComputerUsePermissionResetResult> {
  if (process.platform !== 'darwin') {
    return {
      platform: process.platform,
      helperAppPath: null,
      helperUnavailableReason: null,
      bundleId: null,
      permissions: [
        { id: 'accessibility', status: 'unsupported' },
        { id: 'screenshots', status: 'unsupported' }
      ]
    }
  }

  const helperAppPath = resolveMacOSComputerUseAppPath()
  if (!helperAppPath) {
    throw new RuntimeClientError('accessibility_error', 'Knotport Computer Use.app was not found')
  }

  const unavailableReason = resolveComputerUseHelperUnavailableReason()
  if (unavailableReason) {
    throw new RuntimeClientError('accessibility_error', unavailableReason)
  }

  const bundleId = (await readMacosBundleId(helperAppPath)) ?? DEFAULT_COMPUTER_USE_BUNDLE_ID
  setupHelper?.kill()
  await closeExistingPermissionHelpers(helperAppPath)
  try {
    await resetTccPermission('Accessibility', bundleId)
    await resetTccPermission('ScreenCapture', bundleId)
  } finally {
    // Even a partial reset may have revoked grants; never serve the pre-reset snapshot again.
    computerUsePermissionStatusGate.invalidate()
  }

  return {
    ...(await computerUsePermissionStatusGate.read()),
    bundleId
  }
}

async function closeExistingPermissionHelpers(helperAppPath: string): Promise<void> {
  // Also close setup left from a prior host process, scoped to this bundle and mode.
  const executablePattern = permissionHelperExecutable(helperAppPath).replace(
    /[.*+?^${}()|[\]\\]/g,
    '\\$&'
  )
  await runProcess({
    program: '/usr/bin/pkill',
    args: ['-f', `^${executablePattern}[[:space:]]+--permissions?([[:space:]]|$)`],
    timeoutMs: null,
    stdio: 'ignore'
  }).catch(() => undefined)
}

async function resetTccPermission(service: string, bundleId: string): Promise<void> {
  // TCC grants survive uninstall; explicitly reset the helper's stable bundle identity.
  const result = await resetMacosTccPermission(service, bundleId)
  if (!result.ok) {
    throw new RuntimeClientError(
      'accessibility_error',
      `Could not reset ${service}: ${result.detail}`
    )
  }
}
