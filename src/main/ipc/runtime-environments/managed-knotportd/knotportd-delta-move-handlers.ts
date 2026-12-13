import { ipcMain } from 'electron'
/** IPC for a host an older build changed after conversion: move its newer projects, or keep the server's. */
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  KnotportdDeltaMovePreview,
  KnotportdDeltaMoveResult
} from '../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { requireManagedKnotportdInfrastructure } from '../../../managed-server/lifecycle/knotportd-managed-runtime-context'
import { ensureKnotportdManagedTunnel } from '../../../managed-server/lifecycle/knotportd-managed-tunnel'
import {
  keepKnotportdServerVersion,
  runKnotportdDeltaMove
} from '../../../managed-server/migration/cutover/knotportd-migration-delta-move'
import { planKnotportdDeltaMove } from '../../../managed-server/migration/cutover/knotportd-migration-delta-plan'
import { censusHostRelayTerminalsFor } from '../../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import {
  knotportdMigrationDestinationFor,
  knotportdServerAutomationEnablerFor
} from '../../../managed-server/lifecycle/knotportd-runtime-conversion-wiring'
import { enableMovedKnotportdAutomationsForTarget } from '../../../persistence/migrating-knotportd-catalog/retained-source/knotportd-migration-moved-automations'
import { requiredString } from './knotportd-runtime-lifecycle-handlers'
import { publishResolvedChangedHostStatus } from './runtime-environment-managed-tunnel'
import { runTargetLifecycle } from '../../ssh/ssh-target-lifecycle-queue'

export function registerKnotportdDeltaMoveHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:previewKnotportdDeltaMove',
    (_event, args: { sshTargetId: string }): KnotportdDeltaMovePreview => {
      const { store, target } = requireChangedHost(args)
      const plan = planKnotportdDeltaMove(getUserDataPath(), store, target)
      const { sshTargetId, environmentId, added, notReflected, blockers } = plan
      return { sshTargetId, environmentId, added, notReflected, blockers }
    }
  )
  ipc.handle(
    'runtimeEnvironments:moveKnotportdDelta',
    async (_event, args: { sshTargetId: string }): Promise<KnotportdDeltaMoveResult> => {
      const userDataPath = getUserDataPath()
      const { store, claims, target } = requireChangedHost(args)
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === target.knotportdFence?.environmentId
      )
      if (!environment) {
        throw new Error('This host’s Knotport server is no longer registered.')
      }
      const result = await runKnotportdDeltaMove({
        userDataPath,
        store,
        claims,
        target,
        environment,
        connectDestination: async () =>
          knotportdMigrationDestinationFor(
            await ensureKnotportdManagedTunnel(userDataPath, environment.id)
          ),
        censusHost: censusHostRelayTerminalsFor(target),
        runTargetLifecycle
      })
      if (result.outcome === 'moved') {
        // Tunnel repair may have re-paired the server; read its current credentials.
        const paired = (await listEnvironments(userDataPath)).find(
          (entry) => entry.id === environment.id
        )
        const automationsLeftDisabled = await enableMovedKnotportdAutomationsForTarget(
          userDataPath,
          target.id,
          knotportdServerAutomationEnablerFor(paired ?? environment)
        ).catch((error: unknown) => {
          console.warn('[ssh] Could not re-enable moved automations:', error)
          return 0
        })
        publishResolvedChangedHostStatus(target, environment.id, automationsLeftDisabled)
      }
      return result
    }
  )
  ipc.handle(
    'runtimeEnvironments:keepKnotportdServerVersion',
    async (_event, args: { sshTargetId: string }): Promise<void> => {
      const { store, claims, target, environmentId } = requireChangedHost(args)
      await runTargetLifecycle(target.id, () =>
        keepKnotportdServerVersion({ userDataPath: getUserDataPath(), store, claims, target })
      )
      publishResolvedChangedHostStatus(target, environmentId)
    }
  )
}

function requireChangedHost(args: { sshTargetId: string } | undefined) {
  const sshTargetId = requiredString(args?.sshTargetId, 'SSH target')
  const { targetStore, claims } = requireManagedKnotportdInfrastructure()
  const store = targetStore.getKnotportdMigrationSource()
  const target = store.getSshTarget(sshTargetId)
  if (!target?.knotportdFence?.sourceChangedAt) {
    throw new Error('This SSH host has no changes from an older Knotport to resolve.')
  }
  return { store, claims, target, environmentId: target.knotportdFence.environmentId }
}
