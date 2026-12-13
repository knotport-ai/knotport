import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { z } from 'zod'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'
import {
  KNOTPORTD_STOP_RECEIPTS_DIRNAME,
  KnotportdCompletedStopReceiptSchema,
  KnotportdManagedStopRequestSchema,
  KnotportdDaemonRetirementRecordSchema,
  knotportdManagedStopRequestKey,
  type KnotportdCompletedStopReceipt,
  type KnotportdDaemonRetirementRecord,
  type KnotportdManagedStopRequest
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-stop-request'

const RECEIPT_MAX_BYTES = 64 * 1024

type ReceiptKind = 'completed' | 'retirement' | 'decision'

export function knotportdStopReceiptPath(
  request: KnotportdManagedStopRequest,
  kind: ReceiptKind
): string {
  const { transactionId, instance } = KnotportdManagedStopRequestSchema.parse(request)
  const suffix = kind === 'completed' ? '' : `.${kind}`
  return join(
    dirname(instance.lockPath),
    KNOTPORTD_STOP_RECEIPTS_DIRNAME,
    `${transactionId}${suffix}.json`
  )
}

/** Absent returns null; mismatched request receipts throw. */
export function readKnotportdStopReceipt<T extends { request: KnotportdManagedStopRequest }>(
  request: KnotportdManagedStopRequest,
  kind: ReceiptKind,
  schema: z.ZodType<T>
): T | null {
  const path = knotportdStopReceiptPath(request, kind)
  try {
    if (!lstatSync(path).isFile()) {
      throw new Error('knotportd_stop_receipt_unverifiable')
    }
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    throw error
  }
  const receipt = schema.parse(
    JSON.parse(readNodeFileSyncWithinLimit(path, RECEIPT_MAX_BYTES).buffer.toString('utf8'))
  )
  if (knotportdManagedStopRequestKey(receipt.request) !== knotportdManagedStopRequestKey(request)) {
    throw new Error('knotportd_stop_receipt_mismatch')
  }
  return receipt
}

function writeReceipt(
  request: KnotportdManagedStopRequest,
  kind: ReceiptKind,
  receipt: unknown
): void {
  if (!writeDurableSecureJsonFile(knotportdStopReceiptPath(request, kind), receipt)) {
    throw new Error('knotportd_stop_receipt_permissions_unconfirmed')
  }
}

export function readKnotportdCompletedStopReceipt(
  request: KnotportdManagedStopRequest
): KnotportdCompletedStopReceipt | null {
  return readKnotportdStopReceipt(request, 'completed', KnotportdCompletedStopReceiptSchema)
}

/** Persist only after proven exit and fsync even existing receipts.
 * Missing retirement records remain unverifiable. */
export function persistKnotportdCompletedStopReceipt(
  request: KnotportdManagedStopRequest,
  exitedAt: Date
): KnotportdCompletedStopReceipt {
  const parsed = KnotportdManagedStopRequestSchema.parse(request)
  const retirement = parsed.retireIdleDaemon
    ? (readKnotportdDaemonRetirementRecord(parsed)?.retirement ?? 'unverifiable')
    : undefined
  const receipt = readKnotportdCompletedStopReceipt(parsed) ?? {
    schemaVersion: 1 as const,
    kind: 'knotportd_managed_stop_completed' as const,
    request: parsed,
    exitedAt: exitedAt.toISOString(),
    ...(retirement ? { retirement } : {})
  }
  writeReceipt(parsed, 'completed', receipt)
  return receipt
}

export function readKnotportdDaemonRetirementRecord(
  request: KnotportdManagedStopRequest
): KnotportdDaemonRetirementRecord | null {
  return readKnotportdStopReceipt(request, 'retirement', KnotportdDaemonRetirementRecordSchema)
}

export function persistKnotportdDaemonRetirementRecord(
  request: KnotportdManagedStopRequest,
  outcome: Pick<KnotportdDaemonRetirementRecord, 'retirement' | 'liveSessions' | 'reason'>
): void {
  writeReceipt(request, 'retirement', {
    schemaVersion: 1,
    kind: 'knotportd_managed_stop_retirement',
    request: KnotportdManagedStopRequestSchema.parse(request),
    // Name fields explicitly; extra in-process fields would fail the strict schema.
    retirement: outcome.retirement,
    liveSessions: outcome.liveSessions,
    reason: outcome.reason
  })
}
