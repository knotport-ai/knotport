import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { ManagedServerUpdateDeps } from './managed-server-update-check'
import { autoUpdateManagedKnotportdEnvironment } from '../../managed-server/lifecycle/knotportd-managed-auto-update'
import { requireManagedKnotportdTargetStore } from '../../managed-server/lifecycle/knotportd-managed-runtime-context'
import {
  knotportdUpdateFailedThisLaunch,
  recordKnotportdUpdateFailedThisLaunch
} from '../../managed-server/lifecycle/knotportd-managed-update-failure-memory'

export function managedServerUpdateDeps(userDataPath: string): ManagedServerUpdateDeps {
  const registry = requireManagedKnotportdTargetStore()
  const appVersion = getAppEnvironment().getVersion()
  return {
    autoUpdate: async (environmentId, options) =>
      await autoUpdateManagedKnotportdEnvironment(userDataPath, {
        environmentId,
        appVersion,
        ...options
      }),
    // Re-read the store: caller snapshots may predate an overlapping check's failure.
    recordedUpdateFailure: (target) => {
      const failure = (registry.getTarget(target.id) ?? target).managedServerUpdateFailure
      return failure?.appVersion === appVersion ? failure.reason : null
    },
    // Only attempted failures suppress retry; keep launch-only state out of peer-published SshTarget.
    failedThisLaunch: (target) => knotportdUpdateFailedThisLaunch({ kind: 'ssh', id: target.id }),
    recordUpdateFailure: (target, reason) => {
      recordKnotportdUpdateFailedThisLaunch(
        { kind: 'ssh', id: target.id },
        { code: 'knotportd_update_failed', reason }
      )
      registry.updateTarget(target.id, { managedServerUpdateFailure: { reason, appVersion } })
    },
    clearUpdateFailure: (target) => {
      registry.updateTarget(target.id, { managedServerUpdateFailure: undefined })
    }
  }
}
