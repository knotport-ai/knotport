// Exclusive hard links arbitrate stop versus cancel; cancel cannot succeed once dispatch wins.
import { linkSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  KnotportdManagedStopDecisionSchema,
  KnotportdManagedStopRequestSchema,
  type KnotportdManagedStopDecision,
  type KnotportdManagedStopRequest
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'
import {
  knotportdStopReceiptPath,
  readKnotportdStopReceipt
} from './knotportd-completed-stop-receipt'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

type KnotportdManagedStopDecisionValue = KnotportdManagedStopDecision['decision']

export function readKnotportdManagedStopDecision(
  request: KnotportdManagedStopRequest
): KnotportdManagedStopDecisionValue | null {
  return (
    readKnotportdStopReceipt(request, 'decision', KnotportdManagedStopDecisionSchema)?.decision ??
    null
  )
}

export function claimKnotportdManagedStopDecision(
  input: KnotportdManagedStopRequest,
  decision: KnotportdManagedStopDecisionValue
): KnotportdManagedStopDecisionValue
export function claimKnotportdManagedStopDecision(
  input: KnotportdManagedStopRequest,
  decision: KnotportdManagedStopDecisionValue,
  mayClaim: () => boolean
): KnotportdManagedStopDecisionValue | null
export function claimKnotportdManagedStopDecision(
  input: KnotportdManagedStopRequest,
  decision: KnotportdManagedStopDecisionValue,
  mayClaim?: () => boolean
): KnotportdManagedStopDecisionValue | null {
  const request = KnotportdManagedStopRequestSchema.parse(input)
  const path = knotportdStopReceiptPath(request, 'decision')
  const staged = `${path}.${process.pid}.${randomUUID()}.staged`
  const record: KnotportdManagedStopDecision = {
    schemaVersion: 1,
    kind: 'knotportd_managed_stop_decision',
    request,
    decision
  }
  if (!writeDurableSecureJsonFile(staged, record)) {
    rmSync(staged, { force: true })
    throw new Error('knotportd_managed_stop_decision_permissions_unconfirmed')
  }
  try {
    const canClaim = mayClaim?.() ?? true
    if (canClaim) {
      try {
        linkSync(staged, path)
        return decision
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error
        }
      }
    }
    // Expiration prevents a new claim. A committed decision still owns the stop.
    const standing = readKnotportdManagedStopDecision(request)
    if (!standing && canClaim) {
      throw new Error('knotportd_managed_stop_decision_unverifiable')
    }
    return standing
  } finally {
    try {
      rmSync(staged, { force: true })
    } catch (error) {
      console.warn('[knotportd] could not remove staged managed-stop decision:', error)
    }
  }
}
