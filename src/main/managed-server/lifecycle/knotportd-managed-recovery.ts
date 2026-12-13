import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { KnotportdManagedRecoveryResult } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { recoverInterruptedKnotportdActivation } from '../activation/knotportd-activation-recovery'
import {
  managedKnotportdSlot,
  resolveLinkedKnotportdContext
} from './knotportd-managed-runtime-context'

import { refreshMaintainedKnotportdPairing } from './knotportd-maintenance-pairing-refresh'
import type { LifecycleArgs } from './knotportd-managed-lifecycle'
import {
  withManagedKnotportdLifecycle,
  followLaunchedServerPort
} from './knotportd-managed-lifecycle'

export async function recoverManagedKnotportdEnvironment(
  userDataPath: string,
  args: LifecycleArgs & { acceptChangedState?: boolean }
): Promise<KnotportdManagedRecoveryResult> {
  return await withManagedKnotportdLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedKnotportdContext(environment, deployment, args.signal)
      const result = await recoverInterruptedKnotportdActivation({
        ...managedKnotportdSlot(context, deployment.remotePort, args.signal),
        acceptChangedState: args.acceptChangedState === true
      })
      if (result.outcome !== 'recovered') {
        return result
      }
      const updated = result.readiness
        ? await refreshMaintainedKnotportdPairing(userDataPath, environment.id, result.readiness)
        : environment
      if (result.activeVersion) {
        await followLaunchedServerPort(userDataPath, environment.id)
      }
      return {
        outcome: 'recovered',
        resolution: result.resolution,
        activeVersion: result.activeVersion,
        environment: redactRuntimeEnvironment(updated)
      }
    }
  )
}
