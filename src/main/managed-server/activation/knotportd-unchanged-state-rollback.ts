/** Unchanged state makes restoring the snapshot a no-op, so rollback is one atomic record write. Any doubt keeps record and snapshot. */
import { execKnotportdRemote } from '../install/knotportd-remote-runtime-control'
import { knotportdRemoteBaseDir } from '../install/knotportd-remote-windows-node'
import {
  compareKnotportdStateSnapshotCommand,
  knotportdSnapshotIsUnchanged
} from '../host-state/knotportd-state-snapshot'
import { KNOTPORTD_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { errorMessage } from '../../../shared/errors/error-message'
import { withKnotportdActivationLock } from './knotportd-activation-lock'
import {
  withRolledBackVersion,
  type KnotportdActivationRecord
} from './knotportd-activation-record'
import {
  readKnotportdActivationRecordStrict,
  writeKnotportdActivationRecord
} from './knotportd-activation-record-store'
import { readKnotportdActivationTransaction } from './knotportd-activation-transaction-store'
import {
  initialKnotportdActivationAdmissionCommand,
  parseInitialKnotportdActivationAdmission
} from './knotportd-initial-activation-admission'
import { knotportdSnapshotPath } from './knotportd-incumbent-recovery'
import type { KnotportdSlotOptions } from './knotportd-recovery-slot'

export type KnotportdUnchangedStateRollback =
  | { outcome: 'rolled-back'; record: KnotportdActivationRecord }
  /** `retry` marks a refusal another run or a later boot may clear by itself. */
  | { outcome: 'refused'; code: string; retry: boolean; reason: string }

export async function rollBackUnchangedKnotportdActivation(
  options: KnotportdSlotOptions,
  input: {
    /** The unusable active slot; a record that moved on is not this caller's to roll back. */
    activeVersion: string
    /** Proves the exact predecessor and names a slot dir whose runtime can run the owner probe. */
    provePredecessor: (
      record: KnotportdActivationRecord
    ) => Promise<{ runtimeDir: string } | { refusal: string }>
    now?: () => Date
  }
): Promise<KnotportdUnchangedStateRollback> {
  const refuse = (
    code: string,
    reason: string,
    retry = false
  ): KnotportdUnchangedStateRollback => ({
    outcome: 'refused',
    code,
    retry,
    reason
  })
  try {
    return await withKnotportdActivationLock<KnotportdUnchangedStateRollback>(
      options,
      async () => {
        if (await readKnotportdActivationTransaction(options)) {
          return refuse(
            'knotportd_boot_rollback_transaction_pending',
            'An interrupted activation must be reconciled first.',
            true
          )
        }
        const record = await readKnotportdActivationRecordStrict(options)
        if (record.active !== input.activeVersion) {
          return refuse(
            'knotportd_boot_rollback_record_changed',
            'Another run changed the activation record.',
            true
          )
        }
        if (!record.snapshot) {
          return refuse(
            'knotportd_boot_rollback_snapshot_missing',
            'The activation record names no pre-activation snapshot.'
          )
        }
        const predecessor = await input.provePredecessor(record)
        if ('refusal' in predecessor) {
          return refuse('knotportd_boot_rollback_no_safe_predecessor', predecessor.refusal)
        }
        const owner = parseInitialKnotportdActivationAdmission(
          await execKnotportdRemote(
            options,
            initialKnotportdActivationAdmissionCommand(
              options.host,
              options.userDataDir,
              predecessor.runtimeDir,
              options.nodePath
            )
          )
        )
        if (owner.decision !== 'proceed') {
          return refuse(owner.code, owner.reason, true)
        }
        const snapshotDir = knotportdSnapshotPath(options, record.snapshot.dirName)
        const comparison = await execKnotportdRemote(
          options,
          compareKnotportdStateSnapshotCommand(
            options.host,
            options.userDataDir,
            snapshotDir,
            knotportdRemoteBaseDir(options.host, options.remoteHome)
          )
        ).catch(() => '')
        if (!knotportdSnapshotIsUnchanged(comparison)) {
          return refuse(
            KNOTPORTD_RECOVERY_CHANGED_STATE_CODE,
            `Profile state changed since the snapshot at ${snapshotDir} (or the comparison ` +
              'could not be made), so the previous build was not started against it. The ' +
              'snapshot is retained.'
          )
        }
        const rolledBack = withRolledBackVersion(record, (input.now ?? (() => new Date()))())
        await writeKnotportdActivationRecord(options, rolledBack)
        return { outcome: 'rolled-back', record: rolledBack }
      },
      () =>
        refuse(
          'knotportd_boot_rollback_fence_held',
          'Another run holds the activation fence.',
          true
        )
    )
  } catch (error) {
    return refuse(
      'knotportd_boot_rollback_unverifiable',
      `The rollback preconditions could not be verified: ${errorMessage(error)}`
    )
  }
}
