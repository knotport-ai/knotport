import { rmSync } from 'node:fs'
import type {
  KnotportdManagedStopCancellation,
  KnotportdManagedStopRequest
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import { claimKnotportdManagedStopDecision } from './knotportd-managed-stop-decision'
import {
  knotportdManagedStopRequestPath,
  readKnotportdManagedStopRequest
} from './knotportd-managed-stop-request'

/** Dispatched stops cannot be canceled; their completion verdict remains authoritative. */
export function cancelKnotportdManagedStop(
  request: KnotportdManagedStopRequest,
  standingCancellation: 'canceled' | null = null
): KnotportdManagedStopCancellation['outcome'] {
  const outcome = standingCancellation ?? claimKnotportdManagedStopDecision(request, 'canceled')
  if (outcome === 'canceled') {
    withdrawKnotportdManagedStopRequest(request)
  }
  return outcome
}

export function withdrawKnotportdManagedStopRequest(request: KnotportdManagedStopRequest): void {
  const path = knotportdManagedStopRequestPath(request.instance)
  try {
    if (readKnotportdManagedStopRequest(path).transactionId === request.transactionId) {
      rmSync(path, { force: true })
    }
  } catch {
    // The persisted decision fences this transaction even if its request is gone.
  }
}
