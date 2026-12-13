/** Capture runs only after the incumbent's confirmed exit: a live SQLite WAL is not a backup boundary. */
import { execKnotportdStateMutationOr } from '../host-state/knotportd-state-mutation-exec'
import { knotportdSnapshotsRoot } from '../host-state/knotportd-snapshot-room'
import {
  captureKnotportdStateSnapshotCommand,
  parseKnotportdSnapshotCapture
} from '../host-state/knotportd-state-snapshot'
import { knotportdSnapshotFailureReason } from '../host-state/knotportd-state-snapshot-space'
import { knotportdRemoteBaseDir } from '../install/knotportd-remote-windows-node'
import type {
  KnotportdActivationRecord,
  KnotportdStateSnapshot
} from './knotportd-activation-record'
import type { KnotportdActivateTransaction } from './knotportd-activation-transaction'
import { knotportdSnapshotPath } from './knotportd-incumbent-recovery'
import type { KnotportdSlotOptions } from './knotportd-recovery-slot'

export type KnotportdActivationSnapshotCapture =
  | { state: 'captured' | 'empty'; snapshot: KnotportdStateSnapshot | null }
  | { state: 'failed'; reason: string | null }

export async function captureKnotportdActivationSnapshot(
  options: KnotportdSlotOptions,
  transaction: Pick<KnotportdActivateTransaction, 'snapshot' | 'candidateVersion' | 'startedAt'>,
  recordBefore: KnotportdActivationRecord
): Promise<KnotportdActivationSnapshotCapture> {
  const { dirName } = transaction.snapshot
  const output = await execKnotportdStateMutationOr(
    options,
    captureKnotportdStateSnapshotCommand(
      options.host,
      options.userDataDir,
      knotportdSnapshotPath(options, dirName),
      knotportdRemoteBaseDir(options.host, options.remoteHome),
      {
        snapshotsRoot: knotportdSnapshotsRoot(options),
        keep: [dirName, ...(recordBefore.snapshot ? [recordBefore.snapshot.dirName] : [])]
      }
    ),
    'FAILED'
  )
  const state = parseKnotportdSnapshotCapture(output)
  if (state === 'failed') {
    return { state, reason: knotportdSnapshotFailureReason(output) }
  }
  return {
    state,
    snapshot:
      state === 'captured'
        ? {
            dirName,
            takenBeforeVersion: transaction.candidateVersion,
            readableByVersion: recordBefore.active,
            takenAt: transaction.startedAt
          }
        : null
  }
}
