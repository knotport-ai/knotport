/**
 * Lets a WSL distro stop once its knotportd idle-stops with nothing left to keep (R40). The desktop's
 * holder keeps the distro up; it reads this request and ends after knotportd's pid exits.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { KNOTPORTD_WSL_HOLDER_RELEASE_FILENAME } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-idle-exit'
import { writeSecureFile } from '../../../shared/secure-storage/secure-file'
import { KNOTPORTD_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/knotportd-server-launch-env'
import type { KnotportdDaemonRetirement } from '../daemon/knotportd-daemon-retirement'

export function knotportdWslHolderReleasePath(userDataPath: string): string {
  return join(userDataPath, KNOTPORTD_WSL_HOLDER_RELEASE_FILENAME)
}

/**
 * Only a WSL-host launch has a holder, and only a daemon that proved itself empty and left shows
 * no terminal would die with the distro. Why the launch marker: a setsid'd knotportd may lack WSL_DISTRO_NAME.
 */
export function idleStopMayReleaseWslHolder(
  env: NodeJS.ProcessEnv,
  daemon: KnotportdDaemonRetirement
): boolean {
  return env[KNOTPORTD_WSL_HOST_ENV] === '1' && daemon.retirement === 'retired'
}

export function requestKnotportdWslHolderRelease(userDataPath: string, pid = process.pid): void {
  writeSecureFile(knotportdWslHolderReleasePath(userDataPath), `${pid}\n`)
}

/**
 * A starting knotportd may be given work, so any earlier request no longer stands. WSL-host launches
 * only; never throws, so a locked or unwritable data root cannot fail a start or a stop.
 */
export function withdrawKnotportdWslHolderRelease(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): void {
  if (env[KNOTPORTD_WSL_HOST_ENV] !== '1') {
    return
  }
  try {
    rmSync(knotportdWslHolderReleasePath(userDataPath), { force: true })
  } catch (error) {
    console.error('[knotportd] could not withdraw the WSL holder release request:', error)
  }
}
