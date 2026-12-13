import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  getManagedKnotportdFenceEnvironmentId,
  managedKnotportdServerName
} from '../../../shared/remote-runtime/ssh/managed-knotportd-ssh-owner'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { findKnotportdMigrationSourceCutoverForTarget } from '../../persistence/migrating-knotportd-catalog/cutover-journals/knotportd-migration-cutover-journal'
import { abandonKnotportdConversion } from '../../managed-server/migration/cutover/knotportd-conversion-abandon'
import { retainKnotportdMigrationSource } from '../../persistence/migrating-knotportd-catalog/retained-source/knotportd-migration-source-retention'
import { enableMovedKnotportdAutomationsForTarget } from '../../persistence/migrating-knotportd-catalog/retained-source/knotportd-migration-moved-automations'
import { hasKnotportdTemplate } from '../../knotportd/artifact-slots/knotportd-artifact-materializer'
import { isKnotportdHostUnavailableFixableOnHost } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import { managedServerUpdateDeps } from '../../ssh/host-server/managed-server-update-deps'
import { ensureKnotportdManagedTunnel } from '../../managed-server/lifecycle/knotportd-managed-tunnel'
import { verifyKnotportdManagedServing } from '../../managed-server/lifecycle/knotportd-managed-serving-verify'
import { convertSshTargetToManagedKnotportd } from '../../managed-server/lifecycle/knotportd-runtime-conversion'
import {
  knotportdMigrationDestinationFor,
  knotportdServerAutomationEnablerFor,
  knotportdServerFolderCatalogFor,
  knotportdServerRepositoriesFor
} from '../../managed-server/lifecycle/knotportd-runtime-conversion-wiring'
import { createManagedKnotportdEnvironment } from '../../managed-server/lifecycle/knotportd-runtime-deployment'
import type { HostServerOnConnectDeps } from '../../ssh/host-server/ssh-host-server-on-connect'
import {
  censusSshHostRelaysBeforeSession,
  relayTerminalsOnConnect
} from '../../ssh/legacy-relay/endpoints/ssh-host-relay-terminals-on-connect'
import { requireManagedKnotportdInfrastructure } from '../../managed-server/lifecycle/knotportd-managed-runtime-context'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { setSshHostServerStatus } from '../../ssh/host-server/ssh-host-server-status'
import { trackSshHostServerEvent } from '../../ssh/host-server/ssh-host-server-telemetry'
import { knownSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'
import { knownKnotportdTunnelTransport } from '../../managed-server/lifecycle/knotportd-tunnel-transport-memo'
import { getSshTargetRegistryStore } from '../../ssh/targets/ssh-target-registry'
import { releaseUnreachableKnotportdSetup } from '../../managed-server/migration/cutover/knotportd-unreachable-setup-release'
import { broadcastSshState } from './ssh-renderer-broadcast'
import { connectInFlight } from './ssh-connect-attempt-registry'
import { startLegacyRelayBridge } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-registry'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'

export function hostServerOnConnectDeps(userDataPath: string): HostServerOnConnectDeps {
  const registry = getSshTargetRegistryStore()!
  const claims = registry.getKnotportdRuntimeClaims()
  const store = registry.getKnotportdMigrationSource()
  const appVersion = getAppEnvironment().getVersion()
  const isRegistered = async (environmentId: string): Promise<boolean> =>
    (await listEnvironments(userDataPath)).some((entry) => entry.id === environmentId)
  return {
    // A fence alone may be unfinished setup; only registered servers count.
    managedEnvironmentId: async (target) => {
      const environmentId = getManagedKnotportdFenceEnvironmentId(target)
      return environmentId && (await isRegistered(environmentId)) ? environmentId : null
    },
    ensureTunnel: async (environmentId) => {
      await ensureKnotportdManagedTunnel(userDataPath, environmentId)
    },
    ensureServing: (environmentId) => verifyKnotportdManagedServing(userDataPath, environmentId),
    retainCommittedSource: async (target) => {
      const head = findKnotportdMigrationSourceCutoverForTarget(userDataPath, target.id)
      if (head?.phase !== 'destination-committed') {
        return 0
      }
      await retainKnotportdMigrationSource(userDataPath, head.migrationId, store)
      // Retry what earlier connects could not reach the server to re-enable.
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === head.destinationEnvironmentId
      )
      return environment
        ? enableMovedKnotportdAutomationsForTarget(
            userDataPath,
            target.id,
            knotportdServerAutomationEnablerFor(environment)
          )
        : 0
    },
    hasTemplate: hasKnotportdTemplate,
    recordedUnavailable: (target) =>
      target.managedServerUnavailable?.appVersion === appVersion
        ? target.managedServerUnavailable.reason
        : null,
    recordUnavailable: (target, reason) => {
      if (!isKnotportdHostUnavailableFixableOnHost(reason)) {
        registry.updateTarget(target.id, { managedServerUnavailable: { reason, appVersion } })
      }
    },
    ...managedServerUpdateDeps(userDataPath),
    isEmptyHost: (target) => {
      // An interrupted empty-host deploy passes its own claim, recorded by its provisioning intent.
      const environmentId = getManagedKnotportdFenceEnvironmentId(target)
      return claims.preflight(
        target.id,
        environmentId
          ? { environmentId, recorded: target.knotportdProvisioning !== undefined }
          : undefined
      ).claimable
    },
    relayTerminals: (target) =>
      relayTerminalsOnConnect({
        store,
        targetId: target.id,
        censusHost: async () =>
          censusSshHostRelaysBeforeSession(
            await requireManagedKnotportdInfrastructure().connectionManager.connect(target),
            target.id
          )
      }),
    deploy: (target) =>
      createManagedKnotportdEnvironment(userDataPath, {
        name: target.knotportdProvisioning?.name ?? managedKnotportdServerName(target),
        sshTargetId: target.id
      }),
    convert: async (target, hostProof) => {
      // COMPAT(legacy-relay-bridge): find the panes old relays still run before the tabs remount.
      if (hostProof?.bridged) {
        await startLegacyRelayBridge(target.id)
      }
      const converted = await convertSshTargetToManagedKnotportd(userDataPath, {
        sshTargetId: target.id,
        name: managedKnotportdServerName(target),
        // The connect's own census already answered; a conversion before any session reuses it.
        censusHost: (host) =>
          hostProof ? Promise.resolve(hostProof) : censusHostRelayTerminalsFor(host)(),
        isBridgedPaneLease: isBridgeableLease,
        // Releasing the direct session here would cancel the connect that requested conversion.
        destinationFor: knotportdMigrationDestinationFor,
        serverRepositoriesFor: knotportdServerRepositoriesFor,
        serverFolderCatalogFor: knotportdServerFolderCatalogFor,
        serverAutomationEnablerFor: knotportdServerAutomationEnablerFor
      })
      // A quiet retry's refusal is not the user's attempt, so it keeps their consent.
      const quiet = connectInFlight.get(target.id)?.quiet?.active === true
      if (converted.outcome === 'converted' || (converted.outcome === 'refused' && !quiet)) {
        // Move-anyway consent covers one attempt; retain it on failure so held-fence verification can resume.
        registry.updateTarget(target.id, { managedServerLeaveBehind: undefined })
      }
      return converted
    },
    abandonDeploy: async (target) => {
      const environmentId =
        getManagedKnotportdFenceEnvironmentId(target) ??
        getManagedKnotportdFenceEnvironmentId(registry.getTarget(target.id))
      if (environmentId && !(await isRegistered(environmentId))) {
        claims.release(target.id, environmentId)
        await claims.flush()
      }
    },
    hasUnfinishedConversion: (target) => {
      const head = findKnotportdMigrationSourceCutoverForTarget(userDataPath, target.id)
      return (
        head !== null &&
        !head.supersedesMigrationId &&
        (head.phase === 'source-fenced' || head.phase === 'destination-staged')
      )
    },
    abandonConversion: async (target) => {
      await abandonKnotportdConversion({
        userDataPath,
        store,
        claims,
        targetId: target.id,
        destinationFor: knotportdMigrationDestinationFor
      })
    },
    isFencedBeforeStaging: (target) =>
      findKnotportdMigrationSourceCutoverForTarget(userDataPath, target.id)?.phase ===
      'source-fenced',
    releaseUnreachableSetup: (target) =>
      releaseUnreachableKnotportdSetup({ userDataPath, claims, targetId: target.id }),
    // Read at report time: a deploy or conversion learns the platform while the decision runs.
    report: (target, event) =>
      trackSshHostServerEvent(
        event,
        knownSshHostPlatform(target.id),
        knownKnotportdTunnelTransport(target.id)
      ),
    progress: (target, phase) => {
      // Cancelled decisions keep running; their progress must not revive connection status.
      const attempt = connectInFlight.get(target.id)
      if (!attempt || attempt.quiet?.active) {
        return
      }
      setSshHostServerStatus(target.id, { kind: 'setting-up', phase })
      broadcastSshState(target.id, {
        targetId: target.id,
        status: 'connecting',
        error: null,
        reconnectAttempt: 0
      })
    }
  }
}
