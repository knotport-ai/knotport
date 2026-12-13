// Only process-exited may commit; dispatched phases nest under prepared for released readers.
import {
  serializeKnotportdActivationRecord,
  withDeactivatedVersion,
  withDeactivatedVersionCommitted,
  type KnotportdActivationRecord
} from '../activation/knotportd-activation-record'
import { KNOTPORTD_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from '../activation/knotportd-activation-transaction-schema'
import type { KnotportdManagedStopRequest } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'

export type KnotportdDecommissionTransaction = {
  schemaVersion: typeof KNOTPORTD_ACTIVATION_TRANSACTION_SCHEMA_VERSION
  transactionId: string
  operation: 'decommission'
  phase: 'prepared' | 'stop-dispatched' | 'process-exited'
  startedAt: string
  updatedAt: string
  activeVersion: string
  recordBefore: KnotportdActivationRecord
  recordAfter: KnotportdActivationRecord
  request: KnotportdManagedStopRequest | null
}

/** Released desktops drop this field. */
type KnotportdDecommissionDispatch = {
  phase: 'stop-dispatched' | 'process-exited'
  request: KnotportdManagedStopRequest
}

type KnotportdDecommissionJournal = Omit<KnotportdDecommissionTransaction, 'phase' | 'request'> & {
  phase: 'prepared'
  request: null
  dispatched?: KnotportdDecommissionDispatch
}

export type KnotportdDecommissionRecoveryPlan =
  | { action: 'confirm-decommissioned'; version: string; record: KnotportdActivationRecord | null }
  /** Completion or cancellation must settle a possibly delivered request. */
  | {
      action: 'resume-stop'
      request: KnotportdManagedStopRequest
      record: KnotportdActivationRecord
    }
  | { action: 'keep-serving'; version: string }

export function createKnotportdDecommissionTransaction(options: {
  transactionId: string
  recordBefore: KnotportdActivationRecord & { active: string }
  now: Date
}): KnotportdDecommissionTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: KNOTPORTD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'decommission',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    activeVersion: options.recordBefore.active,
    recordBefore: options.recordBefore,
    recordAfter: withDeactivatedVersion(options.recordBefore),
    request: null
  }
}

export function withKnotportdDecommissionStopDispatched(
  transaction: KnotportdDecommissionTransaction,
  request: KnotportdManagedStopRequest,
  now: Date
): KnotportdDecommissionTransaction {
  return { ...transaction, phase: 'stop-dispatched', updatedAt: now.toISOString(), request }
}

export function withKnotportdDecommissionProcessExited(
  transaction: KnotportdDecommissionTransaction,
  now: Date
): KnotportdDecommissionTransaction {
  return { ...transaction, phase: 'process-exited', updatedAt: now.toISOString() }
}

/** Keep top-level prepared so released readers relaunch the recorded build instead of downgrading.
 * Their parser drops dispatched; their completed-stop path loses activeAppVersion protection. */
export function knotportdDecommissionJournal(
  transaction: KnotportdDecommissionTransaction
): KnotportdDecommissionJournal {
  const { phase, request, ...rest } = transaction
  return phase === 'prepared' || !request
    ? { ...rest, phase: 'prepared', request: null }
    : { ...rest, phase: 'prepared', request: null, dispatched: { phase, request } }
}

export function knotportdDecommissionTransactionDefect(
  transaction: KnotportdDecommissionTransaction
): string | null {
  if (transaction.recordBefore.active !== transaction.activeVersion) {
    return 'decommission version does not match recordBefore'
  }
  if (
    serializeKnotportdActivationRecord(transaction.recordAfter) !==
    serializeKnotportdActivationRecord(withDeactivatedVersion(transaction.recordBefore))
  ) {
    return 'recordAfter is not the deactivated recordBefore'
  }
  if (transaction.request && transaction.request.version !== transaction.activeVersion) {
    return 'stop request names another version'
  }
  return null
}

export function planKnotportdDecommissionRecovery(
  transaction: KnotportdDecommissionTransaction,
  committed: boolean
): KnotportdDecommissionRecoveryPlan {
  if (committed) {
    return { action: 'confirm-decommissioned', version: transaction.activeVersion, record: null }
  }
  if (transaction.phase === 'process-exited') {
    return {
      action: 'confirm-decommissioned',
      version: transaction.activeVersion,
      record: committedKnotportdDecommissionRecord(transaction)
    }
  }
  if (transaction.phase === 'stop-dispatched' && transaction.request) {
    return {
      action: 'resume-stop',
      request: transaction.request,
      record: committedKnotportdDecommissionRecord(transaction)
    }
  }
  return { action: 'keep-serving', version: transaction.activeVersion }
}

/** Preserve advisory fields alongside the journaled recordAfter. */
export function committedKnotportdDecommissionRecord(
  transaction: KnotportdDecommissionTransaction
): KnotportdActivationRecord {
  return withDeactivatedVersionCommitted(transaction.recordBefore)
}
