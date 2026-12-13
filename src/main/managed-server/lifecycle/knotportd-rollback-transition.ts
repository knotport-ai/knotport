import { knotportdRemoteBaseDir } from '../install/knotportd-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type {
  KnotportdRollbackOptions,
  KnotportdRollbackResult
} from '../install/knotportd-remote-rollback'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { withRolledBackVersion } from '../activation/knotportd-activation-record'
import { writeKnotportdActivationRecord } from '../activation/knotportd-activation-record-store'
import { launchAndJudgeKnotportdSlot } from '../activation/knotportd-candidate-launch-verdict'
import { assessKnotportdRollback } from './knotportd-rollback-safety'
import { KNOTPORTD_LOG_FILENAME } from '../install/knotportd-remote-host-support'
import {
  captureKnotportdStateSnapshotCommand,
  knotportdRollbackRescueDirName,
  parseKnotportdSnapshotCapture,
  parseKnotportdSnapshotPresence,
  parseKnotportdSnapshotRestore,
  probeKnotportdStateSnapshotCommand,
  restoreKnotportdStateSnapshotCommand
} from '../host-state/knotportd-state-snapshot'
import {
  newestStateMtimeCommand,
  parseNewestStateMtimeSeconds
} from '../host-state/knotportd-state-newest-mtime'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import type { KnotportdActivationLockControl } from '../activation/knotportd-activation-lock'
import {
  rollbackStartingState,
  type KnotportdRollbackTransaction
} from '../activation/knotportd-activation-transaction'
import {
  createKnotportdRollbackTransaction,
  withKnotportdRollbackPhase,
  withKnotportdRollbackRescue
} from '../activation/knotportd-activation-transaction-transitions'
import { writeKnotportdActivationTransaction } from '../activation/knotportd-activation-transaction-store'
import {
  ROLLBACK_STALE_COUNT,
  rollbackLiveChatRefusal,
  rollbackRecountRefusal
} from './knotportd-rollback-admission'
import { createKnotportdManagedStopRequest } from './knotportd-managed-remote-stop'
import { runFencedStop } from '../activation/knotportd-fenced-stop'
import {
  execKnotportdRemoteOr,
  withoutAbortSignal
} from '../install/knotportd-remote-runtime-control'
import { execKnotportdStateMutationOr } from '../host-state/knotportd-state-mutation-exec'
import {
  knotportdSlotDir,
  resolveKnotportdSlotIdentity,
  type KnotportdSlotIdentity
} from '../activation/knotportd-recovery-slot'
import { knotportdSnapshotPath } from '../activation/knotportd-incumbent-recovery'
import { restoreAfterRejectedCandidate } from '../activation/knotportd-transaction-incumbent'
import {
  readKnotportdRollbackBarrierTarget,
  rollbackBarrierRefusal,
  stopIncumbentBehindTerminalBarrier
} from './knotportd-rollback-terminal-barrier'
import { withKnotportdLogTail } from '../install/knotportd-remote-log-tail'
import { errorMessage } from '../../../shared/errors/error-message'
import { rescueVerdict, putIncumbentBack } from './knotportd-rollback-incumbent'

async function stateWritesSinceActivation(
  options: KnotportdRollbackOptions
): Promise<boolean | null> {
  const activatedAtSeconds = Math.floor(Date.parse(options.record.activatedAt ?? '') / 1000)
  if (!Number.isFinite(activatedAtSeconds)) {
    return null
  }
  const newest = parseNewestStateMtimeSeconds(
    await execKnotportdRemoteOr(
      options,
      newestStateMtimeCommand(
        options.host,
        options.userDataDir,
        knotportdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  return newest === null ? null : newest >= activatedAtSeconds
}

export async function rollbackKnotportdLocked(
  options: KnotportdRollbackOptions,
  lock: KnotportdActivationLockControl
): Promise<KnotportdRollbackResult> {
  const liveChats = rollbackLiveChatRefusal(options.census)
  if (liveChats) {
    return liveChats
  }
  const now = options.now ?? ((): Date => new Date())
  const snapshot = options.record.snapshot
  const presence = snapshot
    ? parseKnotportdSnapshotPresence(
        await execKnotportdRemoteOr(
          options,
          probeKnotportdStateSnapshotCommand(
            options.host,
            knotportdSnapshotPath(options, snapshot.dirName),
            knotportdRemoteBaseDir(options.host, options.remoteHome)
          )
        )
      )
    : 'absent'
  const safety = assessKnotportdRollback({
    record: options.record,
    snapshotPresent: presence === 'unverifiable' ? null : presence === 'present',
    census: options.census,
    targetDaemonProtocol: options.targetDaemonProtocol,
    stateWritesSinceActivation: await stateWritesSinceActivation(options)
  })
  if (safety.safety === 'unsafe') {
    return { outcome: 'refused', code: safety.code, reason: safety.reason }
  }
  if (!snapshot || !options.record.active) {
    return {
      outcome: 'refused',
      code: 'knotportd_rollback_no_active',
      reason: 'No knotportd version is active on this host, so there is nothing to roll back from.'
    }
  }
  let incumbent: KnotportdSlotIdentity
  try {
    incumbent = await resolveKnotportdSlotIdentity(options, options.record.active)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      outcome: 'refused',
      code: 'knotportd_rollback_active_identity_unverifiable',
      reason: `The active knotportd identity could not be verified: ${errorMessage(error)} Nothing was changed.`
    }
  }

  const barrierTarget = await readKnotportdRollbackBarrierTarget(options, incumbent.version)
  if (barrierTarget.state === 'refused') {
    return { outcome: 'refused', code: barrierTarget.code, reason: barrierTarget.reason }
  }
  const startedAt = now()
  let transaction: KnotportdRollbackTransaction = createKnotportdRollbackTransaction({
    transactionId: randomUUID(),
    incumbentVersion: incumbent.version,
    targetVersion: safety.target,
    recordBefore: options.record,
    recordAfter: withRolledBackVersion(options.record, startedAt),
    rescueDirName: knotportdRollbackRescueDirName(incumbent.version, startedAt.getTime()),
    now: startedAt
  })
  const fenced = await runFencedStop({
    admissionFenceId: barrierTarget.fencedManagedStop ? transaction.transactionId : undefined,
    recountCensus: options.recountCensus,
    releaseIncumbentAdmission: options.releaseIncumbentAdmission,
    now: () => now().getTime(),
    refuse: (census) => rollbackRecountRefusal(census, barrierTarget.fencedManagedStop),
    prepare: (deadline) => {
      if (deadline !== undefined) {
        lock.retainOnError()
        transaction = {
          ...transaction,
          stopRequest: createKnotportdManagedStopRequest(
            barrierTarget.context,
            transaction.transactionId,
            deadline
          )
        }
      }
      return writeKnotportdActivationTransaction(options, transaction)
    },
    stale: () => ROLLBACK_STALE_COUNT,
    stop: (stillFenced) => {
      lock.retainOnError()
      // Cancellation after mutation could strand a stopped host; finish or recover instead.
      options = withoutAbortSignal(options)
      // Pre-lock census can go stale; the fenced stop supplies the terminal-safety proof.
      return stopIncumbentBehindTerminalBarrier(
        options,
        transaction.stopRequest ??
          createKnotportdManagedStopRequest(barrierTarget.context, transaction.transactionId),
        stillFenced
      )
    },
    // Withdrawn stops leave the incumbent serving and needing admission reopened.
    stopMayHaveBeenSent: (barrier) => barrier.state !== 'withdrawn'
  })
  if ('refused' in fenced) {
    return fenced.refused
  }
  const blocked = rollbackBarrierRefusal(fenced.stopped)
  if (blocked) {
    if (blocked.retainFence) {
      lock.retain()
    }
    const recovered = blocked.restartIncumbent
      ? ` ${await putIncumbentBack(options, lock, transaction, incumbent)}`
      : ''
    return { outcome: blocked.outcome, code: blocked.code, reason: blocked.reason + recovered }
  }
  transaction = withKnotportdRollbackPhase(transaction, 'incumbent-stopped', now())
  await writeKnotportdActivationTransaction(options, transaction)

  const rescue = parseKnotportdSnapshotCapture(
    await execKnotportdStateMutationOr(
      options,
      captureKnotportdStateSnapshotCommand(
        options.host,
        options.userDataDir,
        knotportdSnapshotPath(options, transaction.rescue.dirName),
        knotportdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (rescue === 'failed') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'knotportd_rollback_rescue_snapshot_failed',
      reason:
        'The current state could not be preserved in a rescue snapshot, so the data root was ' +
        `not replaced. ${recovered}`
    }
  }
  transaction = withKnotportdRollbackRescue(transaction, rescue, now())
  await writeKnotportdActivationTransaction(options, transaction)

  // Restore before launching: older builds must never load newer state.
  const restored = parseKnotportdSnapshotRestore(
    await execKnotportdStateMutationOr(
      options,
      restoreKnotportdStateSnapshotCommand(
        options.host,
        options.userDataDir,
        knotportdSnapshotPath(options, snapshot.dirName),
        knotportdRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (restored !== 'restored') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'knotportd_rollback_restore_failed',
      reason: `The pre-activation snapshot could not be restored (${restored}). ${recovered}`
    }
  }
  transaction = withKnotportdRollbackPhase(transaction, 'rollback-state-restored', now())
  await writeKnotportdActivationTransaction(options, transaction)

  const targetDir = knotportdSlotDir(options, safety.target)
  const { verdict, launchError } = await launchAndJudgeKnotportdSlot(options, {
    remoteInstallDir: targetDir,
    fullVersion: safety.target,
    buildHash: options.targetBuildHash
  })
  if (verdict.decision === 'reject') {
    const reason =
      launchError === undefined
        ? verdict.reason
        : `It failed while starting: ${errorMessage(launchError)}`
    const recovered = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: targetDir,
      launchedVersion: safety.target,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: rescueVerdict(transaction),
      launchedFromState: rollbackStartingState(transaction)
    })
    return {
      outcome: 'failed',
      code: launchError === undefined ? verdict.code : 'knotportd_rollback_target_launch_failed',
      reason: await withKnotportdLogTail(
        options,
        targetDir,
        `The rollback target ${safety.target} did not come up healthy: ${reason} ${recovered} ` +
          `Its stderr is at ${joinRemotePath(options.host, targetDir, KNOTPORTD_LOG_FILENAME)}.`
      )
    }
  }

  // Until target readiness is proven, active must still identify the recoverable incumbent.
  transaction = withKnotportdRollbackPhase(transaction, 'target-ready', now())
  await writeKnotportdActivationTransaction(options, transaction)
  await writeKnotportdActivationRecord(options, transaction.recordAfter)
  return {
    outcome: 'rolled-back',
    target: safety.target,
    discarded: safety.safety === 'lossy' ? safety.discards : [],
    verdict
  }
}
