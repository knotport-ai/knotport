export type ComputerUsePermissionId = 'accessibility' | 'screenshots'

export type ComputerUsePermissionStatus = 'granted' | 'not-granted' | 'unsupported'

export type ComputerUsePermissionState = {
  id: ComputerUsePermissionId
  status: ComputerUsePermissionStatus
}

export type ComputerUsePermissionStatusResult = {
  platform: NodeJS.Platform
  helperAppPath: string | null
  helperUnavailableReason: string | null
  permissions: ComputerUsePermissionState[]
  // macOS reports Accessibility as untrusted behind the lock screen, so a denial read while locked says nothing.
  sessionLocked?: boolean
}

export type ComputerUsePermissionSetupResult = {
  platform: NodeJS.Platform
  helperAppPath: string | null
  permissionId?: ComputerUsePermissionId
  openedSettings: boolean
  launchedHelper: boolean
  launchSuppressed?: 'active' | 'cooldown'
  // Older hosts can still queue a setup launch.
  launchQueued?: boolean
  permissions?: ComputerUsePermissionState[]
  nextStep?: string | null
}

export type ComputerUsePermissionResetResult = ComputerUsePermissionStatusResult & {
  bundleId: string | null
}

export function computerUsePermissionStatusAsSetupResult(
  status: ComputerUsePermissionStatusResult,
  permissionId?: ComputerUsePermissionId
): ComputerUsePermissionStatusResult & ComputerUsePermissionSetupResult {
  return {
    ...status,
    permissionId,
    openedSettings: false,
    launchedHelper: false,
    nextStep: computerUsePermissionNextStep(status, permissionId)
  }
}

export function computerUsePermissionNextStep(
  status: ComputerUsePermissionStatusResult,
  permissionId?: ComputerUsePermissionId
): string | null {
  if (status.sessionLocked) {
    return 'Unlock the Mac to check Computer Use permissions.'
  }
  if (status.helperUnavailableReason) {
    return status.helperUnavailableReason
  }
  const missing = status.permissions.find(
    (permission) =>
      permission.status === 'not-granted' && (!permissionId || permission.id === permissionId)
  )
  return missing
    ? `Open Settings > Computer Use and grant ${missing.id === 'accessibility' ? 'Accessibility' : 'Screen Recording'}, then retry.`
    : null
}
