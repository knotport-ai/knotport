/** Release conversion setups stranded before staging by refused SSH forwarding. Stop any activated slot, unregister, then use undeployed-fence release; source rows remain intact for retry. */
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { removeManagedKnotportdEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-knotportd-store'
import { findKnotportdMigrationSourceCutoverForTarget } from '../../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import { releaseUndeployedMigrationFence } from '../../../ssh/migration-source/knotportd-migration-source-fence'
import { closeKnotportdManagedTunnel } from '../../lifecycle/knotportd-managed-tunnel'
import type { SshTargetKnotportdClaims } from '../../../ssh/targets/ssh-target-knotportd-claims'
import { withKnotportdActivationLock } from '../../activation/knotportd-activation-lock'
import { withDeactivatedVersionCommitted } from '../../activation/knotportd-activation-record'
import {
  readKnotportdActivationRecord,
  writeKnotportdActivationRecord
} from '../../activation/knotportd-activation-record-store'
import { managedKnotportdSlot } from '../../lifecycle/knotportd-managed-runtime-context'
import { resolveKnotportdRemoteContext } from '../../install/knotportd-remote-context'
import { knotportdStopFreedTheHost } from '../../install/knotportd-remote-process-control'
import { knotportdSlotDir, stopKnotportdSlot } from '../../activation/knotportd-recovery-slot'

import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../../ssh/targets/ssh-target-registry'
import { errorMessage } from '../../../../shared/errors/error-message'

export async function releaseUnreachableKnotportdSetup(args: {
  userDataPath: string
  claims: SshTargetKnotportdClaims
  targetId: string
  signal?: AbortSignal
}): Promise<void> {
  const cutover = findKnotportdMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Staged/committed destinations require their own evidence before release.
  if (cutover?.phase !== 'source-fenced') {
    return
  }
  const environmentId = cutover.destinationEnvironmentId
  await closeKnotportdManagedTunnel(environmentId).catch(() => undefined)
  await stopStrandedKnotportd(args.targetId, args.signal).catch((error: unknown) => {
    console.warn(
      `[knotportd] Could not stop the unreachable setup's server: ${errorMessage(error)}`
    )
  })
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  // Unregister first so an interrupted release leaves a recoverable undeployed fence.
  if (await isRegistered(environmentId)) {
    await removeManagedKnotportdEnvironment(args.userDataPath, environmentId)
  }
  await releaseUndeployedMigrationFence({
    userDataPath: args.userDataPath,
    claims: args.claims,
    targetId: args.targetId,
    isDestinationRegistered: isRegistered,
    signal: args.signal
  })
}

/** Clear active only after proven slot exit; daemon terminals may outlive it. */
async function stopStrandedKnotportd(targetId: string, signal?: AbortSignal): Promise<void> {
  const target = getSshTargetRegistryStore()?.getTarget(targetId)
  const connectionManager = getSshConnectionManager()
  if (!target || !connectionManager) {
    return
  }
  const context = await resolveKnotportdRemoteContext(
    target,
    await connectionManager.connect(target),
    signal
  )
  if (!context.activationRecord.active) {
    return
  }
  // Port is irrelevant because this recovery never launches a slot.
  const slot = managedKnotportdSlot(context, 0, signal)
  await withKnotportdActivationLock(
    slot,
    async () => {
      const record = await readKnotportdActivationRecord(slot)
      if (!record.active) {
        return
      }
      const stopped = await stopKnotportdSlot(slot, knotportdSlotDir(slot, record.active), false)
      if (knotportdStopFreedTheHost(stopped)) {
        await writeKnotportdActivationRecord(slot, withDeactivatedVersionCommitted(record))
      }
    },
    () => undefined
  )
}
