import {
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'

import type { KnotportdManagedRollbackResult } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { probeActiveKnotportdReadiness } from '../activation/knotportd-active-readiness'
import { CURRENT_KNOTPORTD_DAEMON_PROTOCOL } from '../activation/knotportd-daemon-protocol-crossing'
import {
  managedKnotportdInstallDir,
  managedKnotportdSlot,
  resolveLinkedKnotportdContext
} from './knotportd-managed-runtime-context'

import { readRemoteKnotportdBuildHash } from '../install/knotportd-remote-build-hash'
import { rollbackKnotportd } from '../install/knotportd-remote-rollback'
import { collectManagedTerminalCensus } from './knotportd-terminal-census-client'
import { updateTerminalCounts } from '../activation/knotportd-fenced-stop'
import { rollbackLiveChatRefusal } from './knotportd-rollback-admission'
import { findIncompleteManagedKnotportdMigration } from './knotportd-managed-migration-status'
import { latestKnotportdMigrationInto } from '../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-rollback-mark'
import { refreshMaintainedKnotportdPairing } from './knotportd-maintenance-pairing-refresh'

import {
  type LifecycleArgs,
  withManagedKnotportdLifecycle,
  followLaunchedServerPort
} from './knotportd-managed-lifecycle'

export async function rollbackManagedKnotportdEnvironment(
  userDataPath: string,
  args: LifecycleArgs
): Promise<KnotportdManagedRollbackResult> {
  return await withManagedKnotportdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedKnotportdContext(environment, deployment, args.signal)
      const record = context.activationRecord
      const target = record.previous
      if (!target) {
        return {
          outcome: 'refused',
          code: 'knotportd_rollback_no_target',
          reason: 'This server has no previous version to roll back to.'
        }
      }
      const crossing = migrationRollbackRefusal(userDataPath, environment, record.activatedAt)
      if (crossing) {
        return crossing
      }
      const slot = managedKnotportdSlot(context, deployment.remotePort, args.signal)
      const targetDir = managedKnotportdInstallDir(context, target)
      const { countFirst, ...recount } = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(userDataPath, environment, record, undefined, options)
      )
      // Recount under lock before rollback stop; this initial census closes no admission.
      const census = await countFirst()
      const chats = rollbackLiveChatRefusal(census)
      if (chats) {
        return chats
      }
      // Require idle because this client cannot prove the older build's daemon protocol attaches to live terminals.
      if (census.liveSessions !== 0) {
        return {
          outcome: 'refused',
          code:
            census.liveSessions === null
              ? 'knotportd_rollback_census_unavailable'
              : 'knotportd_rollback_terminals_running',
          reason:
            census.liveSessions === null
              ? 'The server could not count its terminals and kept chats. Retry when it answers.'
              : 'Close any terminals or kept chats on this server before rolling it back.'
        }
      }
      const targetBuildHash = await readRemoteKnotportdBuildHash(slot, targetDir)
      const result = await rollbackKnotportd({
        ...slot,
        record,
        census,
        ...recount,
        targetBuildHash,
        targetDaemonProtocol: CURRENT_KNOTPORTD_DAEMON_PROTOCOL
      })
      if (result.outcome !== 'rolled-back') {
        return result
      }
      const readiness = await probeActiveKnotportdReadiness(
        { ...slot, remoteInstallDir: targetDir },
        { buildHash: targetBuildHash, fullVersion: result.target }
      )
      const updated = await refreshMaintainedKnotportdPairing(
        userDataPath,
        environment.id,
        readiness
      )
      await followLaunchedServerPort(userDataPath, environment.id)
      return {
        outcome: 'rolled-back',
        environment: redactRuntimeEnvironment(updated),
        activeVersion: result.target,
        discarded: result.discarded
      }
    }
  )
}

/** A post-activation migration is absent from the rollback snapshot; restoring it would discard imported state. */
function migrationRollbackRefusal(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  activatedAt: string | null
): KnotportdManagedRollbackResult | null {
  if (findIncompleteManagedKnotportdMigration(userDataPath, environment.id)) {
    return {
      outcome: 'refused',
      code: 'knotportd_rollback_migration_in_progress',
      reason: 'A migration into this server is still running. Finish it before rolling back.'
    }
  }
  const migratedAt = latestKnotportdMigrationInto(userDataPath, environment)
  if (migratedAt && (activatedAt === null || Date.parse(activatedAt) < Date.parse(migratedAt))) {
    return {
      outcome: 'refused',
      code: 'knotportd_rollback_crosses_migration',
      reason:
        "The previous version's state predates the projects migrated onto this server; " +
        'rolling back would lose them. Deploy forward instead.'
    }
  }
  return null
}
