import { isAbsolute } from 'node:path'
import { accessSync, constants } from 'node:fs'
import { MAC_FIXED_APP_EXECUTABLE_ENV } from '../../../shared/app-lifecycle/launch/macos-fixed-entry'
import { RuntimeClientError } from '../connection/types'

const electron = process.env.KNOTPORT_CLI_ELECTRON_EXECUTABLE
delete process.env.KNOTPORT_CLI_ELECTRON_EXECUTABLE
const packagedElectron =
  process.platform === 'darwin' && electron && isAbsolute(electron) ? electron : null
const fixedExecutable = process.env[MAC_FIXED_APP_EXECUTABLE_ENV]
delete process.env[MAC_FIXED_APP_EXECUTABLE_ENV]
const fixedMacApp =
  process.platform === 'darwin' && fixedExecutable && isAbsolute(fixedExecutable)
    ? fixedExecutable
    : null

export function getFixedMacAppExecutable(): string | null {
  return fixedMacApp
}

export function getPackagedElectronExecutable(): string | null {
  return fixedMacApp ? null : packagedElectron
}

/** App-owned operations retain the root app's update and process identity. */
export function reenterPackagedElectron(): void {
  if (!packagedElectron || fixedMacApp) {
    return
  }
  const execve = process.execve
  if (!execve) {
    throw new RuntimeClientError(
      'unsupported_runtime',
      'The installed Knotport runtime is unavailable. Reinstall Knotport and try again.'
    )
  }
  try {
    accessSync(packagedElectron, constants.X_OK)
    accessSync(process.argv[1], constants.R_OK)
  } catch {
    throw new RuntimeClientError(
      'app_not_found',
      'The installed Knotport app is unavailable. Reinstall Knotport and try again.'
    )
  }
  execve.call(process, packagedElectron, [packagedElectron, ...process.argv.slice(1)], {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1'
  })
}
