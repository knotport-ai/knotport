import { chmodSync, statSync } from 'node:fs'
import process from 'node:process'
import { restrictWindowsPathSync } from '../../../shared/secure-storage/secure-path-windows-acl'

type KnotportdInstanceLockCode =
  | 'knotportd_data_root_unusable'
  | 'knotportd_data_root_wrong_owner'
  | 'knotportd_data_root_shared'
  | 'knotportd_instance_lock_held'
  /** Shared-home/foreign-machine owners may still run and cannot be judged here. */
  | 'knotportd_instance_lock_holder_unverifiable'
  | 'knotportd_instance_lock_foreign_identity'
  | 'knotportd_instance_lock_unreadable'

export class KnotportdInstanceLockError extends Error {
  constructor(
    readonly code: KnotportdInstanceLockCode,
    message: string
  ) {
    super(message)
    this.name = 'KnotportdInstanceLockError'
  }
}

export type KnotportdDataRootPrivacyHooks = {
  platform?: NodeJS.Platform
  restrictWindowsDataRoot?: (dataRoot: string) => boolean
}

/** Repair owned directory permissions before refusing: roots contain credentials and session state. */
export function assertKnotportdDataRootIsPrivate(
  dataRoot: string,
  hooks: KnotportdDataRootPrivacyHooks
): void {
  // Windows synthesizes POSIX mode bits; restrict and verify real ACLs instead.
  if ((hooks.platform ?? process.platform) === 'win32') {
    const restrict =
      hooks.restrictWindowsDataRoot ?? ((path: string) => restrictWindowsPathSync(path, true))
    if (!restrict(dataRoot)) {
      throw new KnotportdInstanceLockError(
        'knotportd_data_root_shared',
        `Could not restrict the knotportd data root ${dataRoot} to this user. knotportd keeps ` +
          'private session and credential state there, so it refuses to start. Point KNOTPORT_USER_DATA at a ' +
          'directory this account owns.'
      )
    }
    return
  }
  let stats
  try {
    stats = statSync(dataRoot)
  } catch (error) {
    throw new KnotportdInstanceLockError(
      'knotportd_data_root_unusable',
      `Cannot stat the knotportd data root ${dataRoot}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  const uid = process.getuid?.()
  if (uid !== undefined && stats.uid !== uid) {
    throw new KnotportdInstanceLockError(
      'knotportd_data_root_wrong_owner',
      `The knotportd data root ${dataRoot} is owned by uid ${stats.uid}, not by uid ${uid} running ` +
        'this process. Give knotportd its own data root (KNOTPORT_USER_DATA) or chown this one.'
    )
  }
  if ((stats.mode & 0o077) === 0) {
    return
  }
  try {
    chmodSync(dataRoot, 0o700)
  } catch {
    // Re-stat to produce the actionable permission error.
  }
  let mode: number
  try {
    mode = statSync(dataRoot).mode
  } catch (error) {
    throw new KnotportdInstanceLockError(
      'knotportd_data_root_unusable',
      `Cannot stat the knotportd data root ${dataRoot}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if ((mode & 0o077) !== 0) {
    throw new KnotportdInstanceLockError(
      'knotportd_data_root_shared',
      `The knotportd data root ${dataRoot} is accessible to other users (mode ` +
        `${(mode & 0o777).toString(8)}) and could not be tightened. knotportd keeps ` +
        'private session and credential state there, so it refuses to start. Run `chmod 700` on it, or point KNOTPORT_USER_DATA ' +
        'at a private directory.'
    )
  }
}
