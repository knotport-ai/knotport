import type { KnotportdManagedRuntimeStatus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import type { KnotportdActivationTransaction } from '../activation/knotportd-activation-transaction'
import { readKnotportdActivationTransaction } from '../activation/knotportd-activation-transaction-store'
import {
  requireManagedKnotportdEnvironment,
  resolveLinkedKnotportdContext
} from './knotportd-managed-runtime-context'
import { currentManagedKnotportdUpdateDeferral } from './knotportd-managed-update-deferrals'
import { findIncompleteManagedKnotportdMigration } from './knotportd-managed-migration-status'
import { collectManagedTerminalCensus } from './knotportd-terminal-census-client'
import { UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { bundledManagedKnotportdVersion } from './knotportd-managed-auto-update'
import { availableManagedKnotportdUpdate } from './knotportd-managed-update-decision'

/** Read host records without repairing them. */
export async function getManagedKnotportdRuntimeStatus(
  userDataPath: string,
  selector: string,
  signal?: AbortSignal,
  options: { terminalCensus?: boolean } = {}
): Promise<KnotportdManagedRuntimeStatus> {
  const { environment, deployment } = await requireManagedKnotportdEnvironment(
    userDataPath,
    selector
  )
  const { status, record, serverTarget } = await runTargetLifecycle(
    deployment.sshTargetId,
    async () => {
      const context = await resolveLinkedKnotportdContext(environment, deployment, signal)
      const record = context.activationRecord
      const transaction = await readKnotportdActivationTransaction({
        conn: context.connection,
        host: context.host,
        remoteHome: context.remoteHome,
        signal
      })
      const status: KnotportdManagedRuntimeStatus = {
        environmentId: environment.id,
        sshTargetId: context.target.id,
        activeVersion: record.active,
        activeAppVersion: record.active ? (record.activeAppVersion ?? null) : null,
        previousVersion: record.previous,
        activatedAt: record.activatedAt,
        rollbackAvailable: Boolean(record.previous && record.snapshot),
        recovery: transaction ? managedRecoveryStatus(transaction) : null,
        terminals:
          options.terminalCensus === false
            ? UNVERIFIABLE_KNOTPORTD_TERMINAL_CENSUS
            : await collectManagedTerminalCensus(userDataPath, environment, record),
        migration: migrationStatus(userDataPath, environment.id),
        deferredUpdate: currentManagedKnotportdUpdateDeferral(environment.id, record)
      }
      return { status, record, serverTarget: context.serverTarget }
    }
  )
  // Outside the host queue: hashing the local template must not hold up host actions.
  // A local template fault hides only the offer, never the host's status.
  const candidateVersion = await bundledManagedKnotportdVersion(serverTarget).catch(() => null)
  return {
    ...status,
    availableUpdate: availableManagedKnotportdUpdate({
      record,
      candidateVersion,
      appVersion: getAppEnvironment().getVersion(),
      deferredCandidateVersion: status.deferredUpdate?.candidateVersion ?? null
    })
  }
}

function managedRecoveryStatus(
  transaction: KnotportdActivationTransaction
): NonNullable<KnotportdManagedRuntimeStatus['recovery']> {
  switch (transaction.operation) {
    case 'activate':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.candidateVersion,
        startedAt: transaction.startedAt
      }
    case 'rollback':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.targetVersion,
        startedAt: transaction.startedAt
      }
    case 'decommission':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.activeVersion,
        startedAt: transaction.startedAt
      }
  }
}

function migrationStatus(
  userDataPath: string,
  environmentId: string
): KnotportdManagedRuntimeStatus['migration'] {
  const migration = findIncompleteManagedKnotportdMigration(userDataPath, environmentId)
  return migration
    ? { migrationId: migration.migrationId, phase: migration.phase, startedAt: migration.startedAt }
    : null
}
