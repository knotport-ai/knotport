// Consume clean idle-stop evidence once; discard failed stops so later crashes cannot inherit it.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  KNOTPORTD_IDLE_STOP_RECORD_FILENAME,
  KnotportdIdleStopRecordSchema,
  type KnotportdIdleStopRecord
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-idle-exit'
import type { KnotportdIdleExitEvidence } from './knotportd-idle-exit-monitor'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

const RECORD_MAX_BYTES = 16 * 1024

export function knotportdIdleStopRecordPath(userDataPath: string): string {
  return join(userDataPath, KNOTPORTD_IDLE_STOP_RECORD_FILENAME)
}

export function writeKnotportdIdleStopRecord(
  userDataPath: string,
  evidence: KnotportdIdleExitEvidence,
  version: string
): void {
  const record: KnotportdIdleStopRecord = {
    schemaVersion: 1,
    kind: 'knotportd_idle_stop',
    pid: process.pid,
    version,
    quietSince: new Date(evidence.quietSince).toISOString(),
    stoppedAt: new Date(evidence.stoppedAt).toISOString(),
    idleTimeoutMs: evidence.timeoutMs
  }
  if (!writeDurableSecureJsonFile(knotportdIdleStopRecordPath(userDataPath), record)) {
    throw new Error('knotportd_idle_stop_record_permissions_unconfirmed')
  }
}

export function consumeKnotportdIdleStopRecord(
  userDataPath: string
): KnotportdIdleStopRecord | null {
  const path = knotportdIdleStopRecordPath(userDataPath)
  let record: KnotportdIdleStopRecord | null = null
  try {
    const raw = readNodeFileSyncWithinLimit(path, RECORD_MAX_BYTES).buffer.toString('utf8')
    record = KnotportdIdleStopRecordSchema.parse(JSON.parse(raw))
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    console.error('[knotportd] ignoring an unreadable idle-stop record:', error)
  }
  rmSync(path, { force: true })
  return record
}

export function discardKnotportdIdleStopRecord(userDataPath: string): void {
  rmSync(knotportdIdleStopRecordPath(userDataPath), { force: true })
}
