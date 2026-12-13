/** Resume through the original readiness gate before undoing: the candidate may already serve changed state, and stopping it could require operator consent before anything can serve again. */
import type { ServeReadiness } from '../../server/serve-readiness'
import { withActivatedVersion } from './knotportd-activation-record'
import { writeKnotportdActivationRecord } from './knotportd-activation-record-store'
import type { KnotportdActivateTransaction } from './knotportd-activation-transaction'
import { writeKnotportdActivationTransaction } from './knotportd-activation-transaction-store'
import { withKnotportdActivationCandidateReady } from './knotportd-activation-transaction-transitions'
import { KnotportdActiveReadinessError } from './knotportd-active-readiness'
import { knotportdLivenessProvenExited } from '../install/knotportd-remote-launch'
import {
  KNOTPORTD_RECOVERY_CHANGED_STATE_CODE,
  type KnotportdManagedRefusal
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import {
  ensureKnotportdSlotServing,
  knotportdSlotDir,
  resolveKnotportdSlotIdentity,
  slotLiveness
} from './knotportd-recovery-slot'
import type { KnotportdIncumbentRecoveryOptions } from './knotportd-incumbent-recovery'
import { isKnotportdLaunchFailure } from './knotportd-launch-failure'

/** Under the held fence, return null (or the candidate's launch failure) for undo; a refusal leaves the host untouched for an operator. */
export async function resumeInterruptedKnotportdCandidate(
  options: KnotportdIncumbentRecoveryOptions,
  transaction: KnotportdActivateTransaction
): Promise<ServeReadiness | KnotportdManagedRefusal | { launchFailure: Error } | null> {
  const snapshotState = transaction.snapshot.state
  const incumbent = transaction.recordBefore.active
  if (
    transaction.phase !== 'snapshot-captured' ||
    snapshotState === 'pending' ||
    // A serving incumbent holds the port and instance lock; undo keeps it.
    (incumbent !== null &&
      !knotportdLivenessProvenExited(
        await slotLiveness(options, knotportdSlotDir(options, incumbent))
      ))
  ) {
    return null
  }
  const candidate = await resolveKnotportdSlotIdentity(options, transaction.candidateVersion)
  const candidateLiveness = await slotLiveness(options, candidate.remoteDir)
  // Old journals lack candidate app version, so commit would drop downgrade protection; undo a possibly serving candidate only with consent.
  if (transaction.candidateAppVersion === undefined) {
    if (knotportdLivenessProvenExited(candidateLiveness) || options.acceptChangedState) {
      return null
    }
    if (candidateLiveness === 'UNKNOWN') {
      throw new Error(
        `Could not tell whether knotportd ${transaction.candidateVersion} is running.`
      )
    }
    return {
      outcome: 'refused',
      verdict: 'live',
      code: KNOTPORTD_RECOVERY_CHANGED_STATE_CODE,
      reason:
        `An older Knotport left version ${transaction.candidateVersion} running without finishing ` +
        'its update, and did not record which app started it, so it was neither committed nor ' +
        'stopped. Recover to stop it, restore the prelaunch snapshot and restart the previous ' +
        'build; what it changed is discarded.'
    }
  }
  // Undo must rule out an unprovable candidate before starting another slot.
  if (candidateLiveness === 'UNKNOWN') {
    return null
  }
  let readiness: ServeReadiness
  try {
    readiness = await ensureKnotportdSlotServing(options, candidate)
  } catch (error) {
    // Only candidate evidence permits undo; unanswered hosts retain the fence.
    if (error instanceof KnotportdActiveReadinessError && error.verdict !== 'unverifiable') {
      // Undo still follows; the failed candidate launch is a failed run all the same.
      return isKnotportdLaunchFailure(error) ? { launchFailure: error } : null
    }
    throw error
  }
  const now = new Date()
  const recordAfter = withActivatedVersion(
    transaction.recordBefore,
    transaction.candidateVersion,
    snapshotState === 'captured'
      ? {
          dirName: transaction.snapshot.dirName,
          takenBeforeVersion: transaction.candidateVersion,
          readableByVersion: incumbent,
          takenAt: transaction.startedAt
        }
      : null,
    now,
    transaction.candidateAppVersion ?? undefined
  )
  await writeKnotportdActivationTransaction(
    options,
    withKnotportdActivationCandidateReady(transaction, recordAfter, now)
  )
  await writeKnotportdActivationRecord(options, recordAfter)
  return readiness
}
