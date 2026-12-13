import process from 'node:process'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'
import { readKnotportdProcessIncarnation } from './knotportd-process-start-time'
import { KnotportdInstanceLockError } from './knotportd-data-root-privacy'
import {
  knotportdCloneMachineHint,
  knotportdPeerIsLiveCloneMachine
} from './knotportd-lock-clone-machine'
import {
  knotportdStaleLockReclaimCommand,
  type KnotportdReclaimHintRuntime
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stale-lock-reclaim'

/** Match machine identity, then legacy boot identity; identity-less records require local-only storage. */
export function knotportdLockHolderLocality(
  holder: KnotportdPeerMachine,
  self: KnotportdPeerMachine,
  dataRootIsOnLocalDisk: () => boolean,
  platform: NodeJS.Platform = process.platform
): 'local' | 'foreign' | 'unknown' {
  if (holder.machineIdentity && self.machineIdentity) {
    if (holder.machineIdentity !== self.machineIdentity) {
      return 'foreign'
    }
    return knotportdPeerIsLiveCloneMachine(holder, self, dataRootIsOnLocalDisk, platform)
      ? 'unknown'
      : 'local'
  }
  if (holder.bootId && holder.bootId === self.bootId) {
    return 'local'
  }
  return dataRootIsOnLocalDisk() ? 'local' : 'unknown'
}

export type KnotportdPeerMachine = {
  machineIdentity?: string
  bootId?: string
  /** Latest of the record's own timestamp and its heartbeat mtime. */
  writtenAtMs?: number
  bootStartedAtMs?: number
  nowMs?: number
}

export function currentKnotportdPeerMachine(): KnotportdPeerMachine {
  const machineIdentity = profileStateAccessMachineIdentity()
  const bootId = readKnotportdProcessIncarnation(process.pid)?.bootId
  return { ...(machineIdentity ? { machineIdentity } : {}), ...(bootId ? { bootId } : {}) }
}

/** PIDs require a provable machine and boot match; unknown peers are never assumed exited. */
export function knotportdPeerPidIsJudgeableHere(
  peer: KnotportdPeerMachine,
  self: KnotportdPeerMachine,
  dataRootIsOnLocalDisk: () => boolean
): boolean {
  if (peer.bootId && self.bootId && peer.bootId !== self.bootId) {
    return false
  }
  return knotportdLockHolderLocality(peer, self, dataRootIsOnLocalDisk) === 'local'
}

export function knotportdLockHolderUnverifiableError(lock: {
  holder: string
  foreign: boolean
  /** The holder runs on another machine that reports this machine-id. */
  cloneMachine?: { role: 'knotportd' | 'desktop' }
  dataRoot: string
  lockPath: string
  /** Managed hosts may lack launchers on PATH, so name this runtime/entry in reclaim hints. */
  hintRuntime: KnotportdReclaimHintRuntime | null
}): KnotportdInstanceLockError {
  const command = knotportdStaleLockReclaimCommand(lock.dataRoot, lock.hintRuntime)
  const reclaim =
    process.platform === 'linux'
      ? `run \`${command}\` on the machine it ran on to check and clear it, or `
      : ''
  const cloneHint = lock.cloneMachine ? ` ${knotportdCloneMachineHint(lock.cloneMachine.role)}` : ''
  return new KnotportdInstanceLockError(
    'knotportd_instance_lock_holder_unverifiable',
    `${lock.holder} holds the data root ${lock.dataRoot}${lock.foreign || lock.cloneMachine ? ' from another machine' : ''}. ` +
      'Knotport cannot check from here whether it is still running, because this data root may be ' +
      `shared with other machines. Stop it there. If it is not running anywhere, ${reclaim}` +
      `delete ${lock.lockPath} once you are sure.${cloneHint}`
  )
}
