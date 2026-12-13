/** Ends a cutover on one proven slot. Collection is never run here: the generation that serves next owns it. */
import type { KnotportdPendingActivationIntent } from '../../../../shared/remote-runtime/serve-supervisor/knotportd-supervised-update-handoff'
import type { KnotportdActivationLockControl } from '../../../../main/managed-server/activation/knotportd-activation-lock'
import type {
  KnotportdActivationRecord,
  KnotportdBaseIdentity,
  KnotportdStateSnapshot
} from '../../../../main/managed-server/activation/knotportd-activation-record'
import type { KnotportdActivateTransaction } from '../../../../main/managed-server/activation/knotportd-activation-transaction'
import type {
  KnotportdSlotIdentity,
  KnotportdSlotOptions
} from '../../../../main/managed-server/activation/knotportd-recovery-slot'
import {
  putTransactionIncumbentBack,
  withActivatedVersion,
  withKnotportdActivationCandidateReady,
  writeKnotportdActivationRecord,
  writeKnotportdActivationTransaction
} from '../../../../main/managed-server/knotportd-serve-update-runtime'
import { supervisedKnotportdRecoveryOptions } from './serve-knotportd-recovery-options'
import {
  clearKnotportdUpdateFailureNotice,
  writeKnotportdUpdateFailureNotice
} from './serve-knotportd-pending-intent'

/** Retiring slots and runtimes is queued for the serving generation, which re-reads every pin when it runs. */
export type KnotportdSettlementMaintenance = {
  transactionId: string
  settled: 'activated' | 'rolled-back'
  candidateVersion: string
}

export function knotportdSettlementMaintenance(
  transaction: Pick<KnotportdActivateTransaction, 'transactionId' | 'candidateVersion'>,
  settled: KnotportdSettlementMaintenance['settled']
): KnotportdSettlementMaintenance {
  const { transactionId, candidateVersion } = transaction
  return { transactionId, settled, candidateVersion }
}

/** Journal first, then the record: a crash between the two is finished by recovery, never undone. */
export async function commitActivatedKnotportdSlot(options: {
  slotOpts: KnotportdSlotOptions
  userDataPath: string
  intent: KnotportdPendingActivationIntent
  recordBefore: KnotportdActivationRecord
  snapshot: KnotportdStateSnapshot | null
  transaction: KnotportdActivateTransaction
  /** The base build a first cutover replaces; boot rollback returns to it only against this identity. */
  previousBase: KnotportdBaseIdentity | undefined
}): Promise<void> {
  const now = new Date()
  const recordAfter = withActivatedVersion(
    options.recordBefore,
    options.intent.candidateVersion,
    options.snapshot,
    now,
    options.intent.candidateAppVersion,
    options.previousBase
  )
  await writeKnotportdActivationTransaction(
    options.slotOpts,
    withKnotportdActivationCandidateReady(options.transaction, recordAfter, now)
  )
  await writeKnotportdActivationRecord(options.slotOpts, recordAfter)
  // A notice from an earlier attempt at this version would contradict the commit.
  await clearKnotportdUpdateFailureNotice(options.userDataPath).catch(() => undefined)
}

/**
 * The candidate never committed, so the snapshot is put back over anything it wrote, under the
 * profile's exclusive admission. If another owner is live or the restore cannot be done, fence,
 * journal and snapshot stay and nothing is started.
 */
export async function settleUnactivatedKnotportdCandidate(options: {
  slotOpts: KnotportdSlotOptions
  userDataPath: string
  intent: KnotportdPendingActivationIntent
  transaction: KnotportdActivateTransaction
  incumbent: KnotportdSlotIdentity
  /** False while the candidate was never spawned, so there is no state to compare. */
  launched: boolean
  lock: KnotportdActivationLockControl
  why: string
}): Promise<{ restored: true } | { restored: false; reason: string }> {
  const { intent, transaction } = options
  const failure = await putTransactionIncumbentBack(
    supervisedKnotportdRecoveryOptions({ ...options.slotOpts, userDataPath: options.userDataPath }),
    options.lock,
    {
      transactionStartedAt: transaction.startedAt,
      launchedVersion: options.launched ? intent.candidateVersion : null,
      incumbent: options.incumbent,
      restoreState: options.launched ? transaction.snapshot : null,
      candidateProcess: transaction.candidateProcess
    },
    // This run saw only its own child exit; whether anything else owns the profile is probed afresh.
    false
  )
  const reason = failure
    ? `Update to ${intent.candidateAppVersion} failed (${options.why}) and candidate slot ` +
      `${intent.candidateVersion} is stopped, but the previous build was not restored: ${failure} ` +
      `The activation fence, journal and snapshot ${transaction.snapshot.dirName} are retained.`
    : `Update to ${intent.candidateAppVersion} failed and was rolled back to ${intent.fromVersion}: ${options.why}`
  await writeKnotportdUpdateFailureNotice(options.userDataPath, intent.candidateAppVersion, reason)
  return failure ? { restored: false, reason } : { restored: true }
}
