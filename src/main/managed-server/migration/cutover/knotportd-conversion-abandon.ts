/** Registered destinations must abort/prove empty, then unregister before fence release so later starts cannot reclaim the host. Never-registered destinations held nothing. */
import { removeManagedKnotportdEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-knotportd-store'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { closeKnotportdManagedTunnel } from '../../lifecycle/knotportd-managed-tunnel'
import {
  abortKnotportdMigrationCutover,
  type KnotportdMigrationAbortResult,
  type KnotportdMigrationCutoverContext,
  type KnotportdMigrationDestinationCatalog
} from './knotportd-migration-cutover-coordinator'
import { findKnotportdMigrationSourceCutoverForTarget } from '../../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import {
  releaseKnotportdMigrationFence,
  releaseUndeployedMigrationFence
} from '../../../ssh/migration-source/knotportd-migration-source-fence'

export async function abandonKnotportdConversion(args: {
  userDataPath: string
  store: KnotportdMigrationCutoverContext['store']
  claims: KnotportdMigrationCutoverContext['claims']
  targetId: string
  destinationFor: (environment: KnownRuntimeEnvironment) => KnotportdMigrationDestinationCatalog
}): Promise<KnotportdMigrationAbortResult | 'none'> {
  const cutover = findKnotportdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Committed delta chains resolve only through the delta flow.
  if (!cutover || cutover.supersedesMigrationId) {
    return 'none'
  }
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  const environment = (await listEnvironments(args.userDataPath)).find(
    (entry) => entry.id === cutover.destinationEnvironmentId
  )
  if (!environment) {
    await releaseUndeployedMigrationFence({ ...args, isDestinationRegistered: isRegistered })
    return 'none'
  }
  const context = { ...args, destination: args.destinationFor(environment) }
  return abortKnotportdMigrationCutover(context, cutover.migrationId, async (aborted) => {
    await closeKnotportdManagedTunnel(environment.id).catch(() => undefined)
    await removeManagedKnotportdEnvironment(args.userDataPath, environment.id)
    await releaseKnotportdMigrationFence(context, aborted)
  })
}
