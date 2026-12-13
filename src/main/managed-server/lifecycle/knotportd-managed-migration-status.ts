import {
  isRetainedKnotportdMigrationSourceCutover,
  type KnotportdMigrationSourceCutover
} from '../../../shared/knotportd-migration/knotportd-migration-source-cutover'
import {
  getKnotportdSshDeployment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { listKnotportdMigrationSourceCutovers } from '../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'

type KnotportdManagedPendingMigration = {
  migrationId: string
  environmentId: string
  name: string
  sshTargetId: string
  phase: KnotportdMigrationSourceCutover['phase']
  startedAt: string
}

/** Unreadable journals must not look like absent migrations. */
export function listPendingManagedKnotportdMigrations(
  userDataPath: string
): KnotportdManagedPendingMigration[] {
  return (
    listKnotportdMigrationSourceCutovers(userDataPath)
      // Committed/retained journals preserve downgrade recovery, not pending migration work.
      .filter(
        (cutover) =>
          cutover.phase !== 'source-retired' && !isRetainedKnotportdMigrationSourceCutover(cutover)
      )
      .map((cutover) => ({
        migrationId: cutover.migrationId,
        environmentId: cutover.destinationEnvironmentId,
        name: cutover.destinationName,
        sshTargetId: cutover.sshTargetId,
        phase: cutover.phase,
        startedAt: cutover.startedAt
      }))
  )
}

export function findIncompleteManagedKnotportdMigration(
  userDataPath: string,
  environmentId: string
): KnotportdManagedPendingMigration | null {
  return (
    listPendingManagedKnotportdMigrations(userDataPath).find(
      (migration) => migration.environmentId === environmentId
    ) ?? null
  )
}

export function environmentMatchesManagedKnotportdCutover(
  environment: KnownRuntimeEnvironment,
  cutover: KnotportdMigrationSourceCutover
): boolean {
  const deployment = getKnotportdSshDeployment(environment)
  return (
    environment.id === cutover.destinationEnvironmentId &&
    environment.name === cutover.destinationName &&
    deployment?.sshTargetId === cutover.sshTargetId &&
    deployment.sshTargetGeneration === cutover.sshTargetGeneration
  )
}
