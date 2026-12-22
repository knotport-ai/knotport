import { join } from 'node:path'
import { isSameUserDataPath } from '../../../shared/remote-runtime/serve-supervisor/serve-user-data-path'

/** Lets a developer point a local build at the installed app's data on purpose. */
export const ALLOW_RELEASE_USER_DATA_ENV = 'KNOTPORT_ALLOW_RELEASE_USER_DATA'

/** The release's package name. Its data folder and its macOS Keychain item are both named after it. */
const RELEASE_APP_NAME = 'knotport'
const DEV_USER_DATA_NAME = 'knotport-dev'
const LOCAL_PACKAGE_USER_DATA_NAME = 'knotport-local'

type GuardedApp = {
  isPackaged: boolean
  getName(): string
  setName(name: string): void
  getPath(name: 'appData' | 'userData'): string
  setPath(name: 'userData', value: string): void
}

/**
 * Release builds are stamped at compile time; every other build is null. One string, so packaging can
 * find in the minified bundle the same value this file reads: verify-release-build-stamp.cjs.
 */
const BUILD_STAMP = `knotport-build-identity:${typeof KNOTPORT_BUILD_IDENTITY === 'undefined' ? null : KNOTPORT_BUILD_IDENTITY}`

export function compiledBuildIdentity(): string | null {
  const identity = BUILD_STAMP.slice(BUILD_STAMP.indexOf(':') + 1)
  return identity === 'null' ? null : identity
}

function sharesReleaseData(path: string, releasePath: string, platform: NodeJS.Platform): boolean {
  return (
    isSameUserDataPath(path, releasePath, platform) ||
    // Case-insensitive disks: a folder that does not exist yet has no canonical spelling to compare.
    (platform === 'darwin' && path.toLowerCase() === releasePath.toLowerCase())
  )
}

/**
 * Local builds seal secrets with another Keychain item or signature than the installed app. Sharing
 * its folder leaves files one of them cannot read, including the key the cloud binds its bots to.
 */
export function keepOutOfReleaseUserData(
  app: GuardedApp,
  options: {
    env?: NodeJS.ProcessEnv
    platform?: NodeJS.Platform
    buildIdentity?: string | null
  } = {}
): void {
  const { env = process.env, platform = process.platform } = options
  const { buildIdentity = compiledBuildIdentity() } = options
  // Unstamped packages are isolated only on macOS, where Keychain access depends on the signature.
  const local = !app.isPackaged || (platform === 'darwin' && buildIdentity === null)
  if (!local || env[ALLOW_RELEASE_USER_DATA_ENV] === '1') {
    return
  }
  const appData = app.getPath('appData')
  if (!sharesReleaseData(app.getPath('userData'), join(appData, RELEASE_APP_NAME), platform)) {
    return
  }
  const isolated = join(appData, app.isPackaged ? LOCAL_PACKAGE_USER_DATA_NAME : DEV_USER_DATA_NAME)
  console.warn(
    `[startup] This local build will not use the installed app's data. Using ${isolated}; set ${ALLOW_RELEASE_USER_DATA_ENV}=1 to share it.`
  )
  app.setPath('userData', isolated)
}

/**
 * Electron names the macOS Keychain item after the app name it has just before ready, and Keychain
 * names are case-sensitive. Releases seal with "knotport Safe Storage", so a build whose manifest
 * spells the name differently would lose every saved secret. Call before ready.
 */
export function pinReleaseKeychainName(
  app: GuardedApp,
  platform: NodeJS.Platform = process.platform
): void {
  const name = app.getName()
  if (
    platform === 'darwin' &&
    app.isPackaged &&
    name !== RELEASE_APP_NAME &&
    name.toLowerCase() === RELEASE_APP_NAME
  ) {
    // Renaming can move a data folder that was never set explicitly.
    const userData = app.getPath('userData')
    app.setName(RELEASE_APP_NAME)
    app.setPath('userData', userData)
  }
}
