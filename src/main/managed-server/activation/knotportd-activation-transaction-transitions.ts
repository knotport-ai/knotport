import type { KnotportdActivationRecord } from './knotportd-activation-record'
import { KNOTPORTD_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from './knotportd-activation-transaction-schema'
import type { KnotportdCandidateProcess } from './knotportd-foreground-candidate-process'
import type {
  KnotportdActivateTransaction,
  KnotportdRollbackTransaction
} from './knotportd-activation-transaction'

export function createKnotportdActivationTransaction(options: {
  transactionId: string
  candidateVersion: string
  appVersion?: string
  recordBefore: KnotportdActivationRecord
  snapshotDirName: string
  now: Date
}): KnotportdActivateTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: KNOTPORTD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'activate',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    candidateVersion: options.candidateVersion,
    candidateAppVersion: options.appVersion ?? null,
    recordBefore: options.recordBefore,
    recordAfter: null,
    snapshot: { dirName: options.snapshotDirName, state: 'pending' }
  }
}

export function withKnotportdActivationIncumbentStopped(
  transaction: KnotportdActivateTransaction,
  now: Date
): KnotportdActivateTransaction {
  return {
    ...transaction,
    phase: 'incumbent-stopped',
    updatedAt: now.toISOString()
  }
}

export function withKnotportdActivationSnapshot(
  transaction: KnotportdActivateTransaction,
  state: 'captured' | 'empty',
  now: Date
): KnotportdActivateTransaction {
  return {
    ...transaction,
    phase: 'snapshot-captured',
    updatedAt: now.toISOString(),
    snapshot: { dirName: transaction.snapshot.dirName, state }
  }
}

export function withKnotportdActivationCandidateProcess(
  transaction: KnotportdActivateTransaction,
  candidateProcess: KnotportdCandidateProcess,
  now: Date
): KnotportdActivateTransaction {
  return { ...transaction, updatedAt: now.toISOString(), candidateProcess }
}

export function withKnotportdActivationCandidateReady(
  transaction: KnotportdActivateTransaction,
  recordAfter: KnotportdActivationRecord,
  now: Date
): KnotportdActivateTransaction {
  return {
    ...transaction,
    phase: 'candidate-ready',
    updatedAt: now.toISOString(),
    recordAfter
  }
}

export function createKnotportdRollbackTransaction(options: {
  transactionId: string
  incumbentVersion: string
  targetVersion: string
  recordBefore: KnotportdActivationRecord
  recordAfter: KnotportdActivationRecord
  rescueDirName: string
  now: Date
}): KnotportdRollbackTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: KNOTPORTD_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'rollback',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    incumbentVersion: options.incumbentVersion,
    targetVersion: options.targetVersion,
    recordBefore: options.recordBefore,
    recordAfter: options.recordAfter,
    rescue: { dirName: options.rescueDirName, state: 'pending' }
  }
}

export function withKnotportdRollbackPhase(
  { stopRequest: _stopRequest, ...transaction }: KnotportdRollbackTransaction,
  phase: 'incumbent-stopped' | 'rollback-state-restored' | 'target-ready',
  now: Date
): KnotportdRollbackTransaction {
  return { ...transaction, phase, updatedAt: now.toISOString() }
}

export function withKnotportdRollbackRescue(
  transaction: KnotportdRollbackTransaction,
  state: 'captured' | 'empty',
  now: Date
): KnotportdRollbackTransaction {
  return {
    ...transaction,
    phase: 'rescue-captured',
    updatedAt: now.toISOString(),
    rescue: { dirName: transaction.rescue.dirName, state }
  }
}
