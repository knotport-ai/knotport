// Lost stop answers are unverifiable; only confirmed exit or cancellation releases the fence.
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  cancelRemoteKnotportdManagedStop,
  completeRemoteKnotportdManagedStop,
  KnotportdManagedStopDispatchExpiredError
} from './knotportd-managed-remote-stop'
import type { KnotportdSlotOptions } from '../activation/knotportd-recovery-slot'
import type {
  KnotportdDaemonRetirementVerdict,
  KnotportdManagedStopRequest
} from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import { errorMessage } from '../../../shared/errors/error-message'

type KnotportdDecommissionStopSettlement =
  | { state: 'exited'; retirement: KnotportdDaemonRetirementVerdict }
  /** Confirmed cancellation leaves the incumbent serving. */
  | { state: 'withdrawn'; verdict: 'live' | 'unverifiable'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; verdict: 'live' | 'unverifiable'; reason: string }

export async function settleKnotportdDecommissionStop(
  options: KnotportdSlotOptions,
  request: KnotportdManagedStopRequest,
  stillFenced?: () => boolean
): Promise<KnotportdDecommissionStopSettlement> {
  let verdict: 'live' | 'unverifiable'
  let reason: string
  try {
    const completion = await completeRemoteKnotportdManagedStop(options, request, stillFenced)
    if (completion.verdict === 'exited') {
      // A completion without a recorded outcome proves exit but not retirement.
      return { state: 'exited', retirement: completion.retirement ?? 'unverifiable' }
    }
    verdict = completion.verdict
    reason = `knotportd ${request.version} did not exit (${completion.verdict}).`
  } catch (error) {
    if (error instanceof KnotportdManagedStopDispatchExpiredError) {
      return { state: 'withdrawn', verdict: 'unverifiable', reason: error.message }
    }
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    verdict = 'unverifiable'
    reason = `The host gave no verifiable stop verdict: ${errorMessage(error)}`
  }
  try {
    const cancellation = await cancelRemoteKnotportdManagedStop(options, request)
    if (cancellation.outcome === 'canceled') {
      return {
        state: 'withdrawn',
        verdict,
        reason: `${reason} The stop request was withdrawn; knotportd keeps serving.`
      }
    }
    return {
      state: 'unsettled',
      verdict: 'live',
      reason: `${reason} knotportd already acted on the request and is still stopping.`
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      state: 'unsettled',
      verdict: 'unverifiable',
      reason: `${reason} Withdrawing the request gave no verifiable answer: ${errorMessage(error)}`
    }
  }
}

/** Completion can publish. Recovery first arbitrates with the listener over an unclaimed intent. */
export async function recoverFencedKnotportdStop(
  options: KnotportdSlotOptions,
  request: KnotportdManagedStopRequest
): Promise<KnotportdDecommissionStopSettlement> {
  const cancellation = await cancelRemoteKnotportdManagedStop(options, request)
  return cancellation.outcome === 'canceled'
    ? { state: 'withdrawn', verdict: 'live', reason: 'The unclaimed stop was withdrawn.' }
    : settleKnotportdDecommissionStop(options, request)
}
