/** Check snapshot room before stopping a serving incumbent (#30491). */
import { knotportdRemoteBaseDir } from '../install/knotportd-remote-windows-node'
import { execKnotportdRemoteOr } from '../install/knotportd-remote-runtime-control'
import {
  KNOTPORTD_STATE_SNAPSHOT_DIR,
  type KnotportdActivationRecord
} from '../activation/knotportd-activation-record'
import {
  knotportdSnapshotShortfallKb,
  knotportdSnapshotShortfallMessage,
  knotportdSnapshotSpaceCommand,
  parseKnotportdSnapshotSpace
} from './knotportd-state-snapshot-space'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { KnotportdSlotOptions } from '../activation/knotportd-recovery-slot'

export const KNOTPORTD_SNAPSHOT_SPACE_INSUFFICIENT_CODE = 'knotportd_snapshot_space_insufficient'

export function knotportdSnapshotsRoot(
  options: Pick<KnotportdSlotOptions, 'host' | 'remoteHome'>
): string {
  return joinRemotePath(
    options.host,
    knotportdRemoteBaseDir(options.host, options.remoteHome),
    KNOTPORTD_STATE_SNAPSHOT_DIR
  )
}

/** Unknown room proceeds to authoritative capture; return a refusal only for proven insufficient space. */
export async function knotportdSnapshotRoomRefusal(
  options: KnotportdSlotOptions,
  record: KnotportdActivationRecord,
  fullVersion: string
): Promise<string | null> {
  const baseDir = knotportdRemoteBaseDir(options.host, options.remoteHome)
  const command = knotportdSnapshotSpaceCommand(
    options.host,
    options.userDataDir,
    knotportdSnapshotsRoot(options),
    baseDir,
    record.snapshot ? [record.snapshot.dirName] : []
  )
  if (!command) {
    return null
  }
  const space = parseKnotportdSnapshotSpace(await measureRoom(options, command))
  const shortfall = knotportdSnapshotShortfallKb(space)
  return space && shortfall !== null
    ? knotportdSnapshotShortfallMessage(space, shortfall, {
        userDataDir: options.userDataDir,
        baseDir,
        fullVersion,
        active: record.active
      })
    : null
}

async function measureRoom(options: KnotportdSlotOptions, command: string): Promise<string> {
  try {
    return await execKnotportdRemoteOr(options, command)
  } catch (error) {
    // Unconfirmed read-only cleanup leaves room unknown; capture decides, unless caller cancelled.
    if (isUnconfirmedSshCommandTermination(error) && !options.signal?.aborted) {
      return ''
    }
    throw error
  }
}
