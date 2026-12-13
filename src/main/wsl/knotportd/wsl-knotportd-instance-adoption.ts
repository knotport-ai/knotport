/** Adopt serving unrecorded knotportd under the activation fence only when lock, readiness and installed build identify the same process. Never kill it without census; launching another loses the instance lock. Normal update admission handles version changes. */
import { KNOTPORTD_LOCK_FILE_NAME } from '../../knotportd/instance-lock/knotportd-instance-lock'
import {
  parseKnotportdInstanceLockRecord,
  type KnotportdLockRecord
} from '../../knotportd/instance-lock/knotportd-instance-lock-record'
import { compareKnotportdProcessIdentity } from '../../knotportd/instance-lock/knotportd-process-start-time'
import type { KnotportdActivationRecord } from '../../managed-server/activation/knotportd-activation-record'
import {
  readKnotportdActivationRecord,
  writeKnotportdActivationRecord
} from '../../managed-server/activation/knotportd-activation-record-store'
import { evaluateKnotportdActivation } from '../../managed-server/activation/knotportd-activation-gate'
import { withKnotportdActivationLock } from '../../managed-server/activation/knotportd-activation-lock'
import { sameKnotportdActivationRecord } from '../../managed-server/activation/knotportd-activation-transaction'
import { readKnotportdActivationTransaction } from '../../managed-server/activation/knotportd-activation-transaction-store'
import { readRemoteKnotportdManagedStopTarget } from '../../managed-server/lifecycle/knotportd-managed-remote-stop'
import {
  knotportdSlotDir,
  resolveKnotportdSlotIdentity,
  type KnotportdSlotOptions
} from '../../managed-server/activation/knotportd-recovery-slot'
import { KNOTPORTD_PID_FILENAME } from '../../managed-server/install/knotportd-remote-host-support'
import {
  parseKnotportdReadinessWaitOutput,
  readKnotportdReadinessNowCommand
} from '../../managed-server/install/knotportd-remote-readiness-wait'
import { readBoundedKnotportdRemoteRecord } from '../../managed-server/install/knotportd-remote-record-file'
import { execKnotportdRemote } from '../../managed-server/install/knotportd-remote-runtime-control'
import {
  KNOTPORTD_INSTALL_MODEL,
  remoteInstallDirName,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readWslGuestIdentity,
  wslGuestKnotportdIncarnation,
  type WslGuestIdentity
} from '../execution/wsl-guest-process-identity'
import type { WslKnotportdInstanceLockRead } from './wsl-knotportd-connect-state-snapshot'

const LOCK_RECORD_MAX_BYTES = 64 * 1024
const UNRECORDED_KNOTPORTD_CODE = 'wsl_knotportd_unrecorded_instance_unverifiable'

export type WslKnotportdAdoption =
  | { outcome: 'none' }
  | { outcome: 'adopted'; version: string; pid: number; record: KnotportdActivationRecord }

export class WslKnotportdUnrecordedInstanceError extends Error {
  readonly code = UNRECORDED_KNOTPORTD_CODE
  constructor(message: string) {
    super(message)
    this.name = 'WslKnotportdUnrecordedInstanceError'
  }
}

type LockHolder = { pid: number; version: string }

async function readLiveLockHolder(
  slot: KnotportdSlotOptions,
  preRead?: WslKnotportdInstanceLockRead
): Promise<LockHolder | null> {
  const lockPath = joinRemotePath(slot.host, slot.userDataDir, KNOTPORTD_LOCK_FILE_NAME)
  const read =
    preRead ?? (await readBoundedKnotportdRemoteRecord(slot, lockPath, LOCK_RECORD_MAX_BYTES))
  const lock = read.state === 'present' ? parseKnotportdInstanceLockRecord(read.raw) : null
  // Desktop-role or malformed locks identify no knotportd to adopt.
  if (!lock || lock.role === 'desktop') {
    return null
  }
  // Adopt only proven-live holders; otherwise let the host's instance lock arbitrate launch.
  // The snapshot's identity counts only if it was read for this same pid.
  const known =
    preRead?.state === 'present' && preRead.holder?.pid === lock.pid ? preRead.holder.guest : null
  return (await lockHolderLiveness(slot, lock, known)) === 'live'
    ? { pid: lock.pid, version: lock.version }
    : null
}

type LockHolderLiveness = 'live' | 'unverifiable' | 'exited'

/** A PID is no identity after a distro restart reuses it: the lock's boot id and start ticks are. */
async function lockHolderLiveness(
  slot: KnotportdSlotOptions,
  lock: KnotportdLockRecord,
  known: WslGuestIdentity | null = null
): Promise<LockHolderLiveness> {
  const guest = known ?? (await readWslGuestIdentity(slot.conn, lock.pid))
  if (!guest) {
    return 'unverifiable'
  }
  const incarnation = wslGuestKnotportdIncarnation(guest)
  // The guest answered, and no process has that PID.
  if (!incarnation) {
    return 'exited'
  }
  // Compare boot IDs case-insensitively because readers normalize them.
  const recorded = lock.bootId ? { ...lock, bootId: lock.bootId.toLowerCase() } : lock
  const verdict = compareKnotportdProcessIdentity(lock.pid, recorded, {
    incarnation: () => incarnation,
    // Ignore wall-clock starts: guest clocks jump after host sleep.
    startedAtMs: () => null,
    platform: 'linux'
  })
  return verdict === 'matches' ? 'live' : verdict === 'differs' ? 'exited' : 'unverifiable'
}

async function readSlotPid(slot: KnotportdSlotOptions, version: string): Promise<number | null> {
  const pidFile = joinRemotePath(slot.host, knotportdSlotDir(slot, version), KNOTPORTD_PID_FILENAME)
  const raw = await execKnotportdRemote(slot, `cat ${quotePosixShell(pidFile)} 2>/dev/null || true`)
  const pid = Number.parseInt(raw.trim(), 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

/** The holder's slot must publish readiness for this pid, from the build installed there. */
async function proveHolderServesItsSlot(
  slot: KnotportdSlotOptions,
  holder: LockHolder
): Promise<void> {
  const label = `A knotportd (pid ${holder.pid}, ${holder.version}) is running in this distro but is not the recorded one`
  const dirName = remoteInstallDirName(KNOTPORTD_INSTALL_MODEL, holder.version)
  if (!remoteInstallVersionDirRegex(KNOTPORTD_INSTALL_MODEL).test(dirName)) {
    throw new WslKnotportdUnrecordedInstanceError(`${label}, and its version is not a slot name.`)
  }
  const target = await readRemoteKnotportdManagedStopTarget(slot, holder.version)
  if (target.state !== 'ready' || target.context.instance.pid !== holder.pid) {
    throw new WslKnotportdUnrecordedInstanceError(
      `${label}, and it cannot be identified: ${target.state === 'refused' ? target.reason : 'its readiness names another process.'}`
    )
  }
  const identity = await resolveKnotportdSlotIdentity(slot, holder.version)
  const readiness = parseKnotportdReadinessWaitOutput(
    slot.host,
    await execKnotportdRemote(slot, readKnotportdReadinessNowCommand(slot.host, identity.remoteDir))
  )
  const verdict = evaluateKnotportdActivation(
    readiness.state === 'ready' ? readiness.readiness : null,
    {
      buildHash: identity.buildHash,
      fullVersion: identity.version
    }
  )
  if (verdict.decision === 'reject') {
    throw new WslKnotportdUnrecordedInstanceError(`${label}, and ${verdict.reason}`)
  }
}

function adoptedRecord(
  record: KnotportdActivationRecord,
  version: string,
  now: Date
): KnotportdActivationRecord {
  if (record.active === version) {
    return record
  }
  const { activeAppVersion, previousAppVersion: _previousAppVersion, ...rest } = record
  return {
    ...rest,
    active: version,
    previous: record.active ?? record.previous,
    ...(record.active && activeAppVersion ? { previousAppVersion: activeAppVersion } : {}),
    activatedAt: now.toISOString(),
    // Prelaunch snapshot belongs to another activation; rollback must not restore it.
    snapshot: null
  }
}

/** Adopt lock owners missing from record/pid file only with proof; otherwise refuse rather than launch into an occupied instance lock. */
export async function adoptUnrecordedWslKnotportd(
  slot: KnotportdSlotOptions,
  record: KnotportdActivationRecord,
  now: () => Date = () => new Date(),
  /** This connect's snapshot of the lock; the fenced re-check below always reads the host. */
  preReadLock?: WslKnotportdInstanceLockRead
): Promise<WslKnotportdAdoption> {
  const holder = await readLiveLockHolder(slot, preReadLock)
  if (!holder) {
    return { outcome: 'none' }
  }
  if (
    record.active === holder.version &&
    (await readSlotPid(slot, holder.version)) === holder.pid
  ) {
    return { outcome: 'none' }
  }
  await proveHolderServesItsSlot(slot, holder)
  return withKnotportdActivationLock(
    slot,
    async () => {
      const current = await readKnotportdActivationRecord(slot)
      if (!sameKnotportdActivationRecord(current, record)) {
        throw new WslKnotportdUnrecordedInstanceError(
          'The activation record changed while an unrecorded knotportd was being adopted. Retry.'
        )
      }
      if (await readKnotportdActivationTransaction(slot)) {
        throw new WslKnotportdUnrecordedInstanceError(
          'An interrupted activation is pending, so an unrecorded knotportd cannot be adopted yet.'
        )
      }
      const again = await readLiveLockHolder(slot)
      if (again?.pid !== holder.pid || again.version !== holder.version) {
        throw new WslKnotportdUnrecordedInstanceError(
          'The unrecorded knotportd changed while it was being adopted. Retry.'
        )
      }
      const pidFile = joinRemotePath(
        slot.host,
        knotportdSlotDir(slot, holder.version),
        KNOTPORTD_PID_FILENAME
      )
      await execKnotportdRemote(
        slot,
        `(umask 077 && printf '%s\\n' ${String(holder.pid)} > ${quotePosixShell(pidFile)})`
      )
      const next = adoptedRecord(current, holder.version, now())
      if (next !== current) {
        await writeKnotportdActivationRecord(slot, next)
      }
      return {
        outcome: 'adopted' as const,
        version: holder.version,
        pid: holder.pid,
        record: next
      }
    },
    () => {
      throw new WslKnotportdUnrecordedInstanceError(
        'Another Knotport is changing this distro’s server, so an unrecorded knotportd cannot be adopted now.'
      )
    }
  )
}
