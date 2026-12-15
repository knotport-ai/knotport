import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  computerUsePermissionStatusAsSetupResult,
  type ComputerUsePermissionSetupResult,
  type ComputerUsePermissionStatusResult
} from '../../shared/computer/computer-use-permissions-types'

export const runComputerPermissions: CommandHandler = async ({ flags, client, json }) => {
  const id = getComputerPermissionSetupId(flags)
  if (flags.get('open') === true) {
    const result = await client.call<ComputerUsePermissionSetupResult>('computer.permissions', {
      id,
      openSetup: true,
      skipGranted: true
    })
    printResult(result, json, formatComputerPermissions)
    return
  }
  // Use the status-only method even when the CLI is connected to an older host.
  const status = await client.call<ComputerUsePermissionStatusResult>(
    'computer.permissionsStatus',
    {}
  )
  printResult(
    { ...status, result: computerUsePermissionStatusAsSetupResult(status.result, id) },
    json,
    formatComputerPermissions
  )
}

function getComputerPermissionSetupId(
  flags: Map<string, string | boolean>
): 'accessibility' | 'screenshots' | undefined {
  const id = getOptionalStringFlag(flags, 'id')
  if (id === undefined || id === 'accessibility' || id === 'screenshots') {
    return id
  }
  throw new RuntimeClientError('invalid_argument', '--id must be "accessibility" or "screenshots"')
}

function formatComputerPermissions(value: ComputerUsePermissionSetupResult): string {
  if (value.platform !== 'darwin') {
    return 'Computer-use permission setup is only required on macOS.'
  }
  const firstLine = permissionSetupHeadline(value)
  return [
    firstLine,
    `Helper app: ${value.helperAppPath}`,
    `Permissions: ${value.permissions?.map((permission) => `${permission.id}=${permission.status}`).join(', ') ?? 'unknown'}`,
    value.nextStep ? `Next: ${value.nextStep}` : 'The requested permissions are granted.',
    value.launchedHelper
      ? 'Use the Allow buttons or drag "Knotport Computer Use" into the macOS permission list.'
      : null
  ]
    .filter((line) => line !== null)
    .join('\n')
}

function permissionSetupHeadline(result: ComputerUsePermissionSetupResult): string {
  if (result.launchSuppressed === 'active') {
    return 'Knotport Computer Use permission setup is already open.'
  }
  if (result.launchSuppressed === 'cooldown') {
    return 'Knotport Computer Use permission setup was recently opened. Wait a few seconds before opening it again.'
  }
  if (result.launchQueued) {
    return 'Queued Knotport Computer Use permission setup; a newer request or a reset may replace it.'
  }
  return result.launchedHelper
    ? 'Opened Knotport Computer Use permission setup.'
    : 'Computer Use permissions checked.'
}
