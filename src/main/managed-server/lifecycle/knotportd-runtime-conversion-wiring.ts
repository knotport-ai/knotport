import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { disconnectRegisteredSshTarget } from '../../ipc/ssh/ssh-session-teardown'
import type { KnotportdMigrationDestinationCatalog } from '../migration/cutover/knotportd-migration-cutover-coordinator'
import {
  abortRemoteKnotportdMigrationCatalog,
  commitRemoteKnotportdMigrationCatalog,
  readRemoteKnotportdMigrationCatalogState,
  stageRemoteKnotportdMigrationCatalog
} from '../migration/catalog/knotportd-migration-catalog-client'
import {
  listRemoteKnotportdRepositories,
  type KnotportdServerRepository
} from '../migration/linking/knotportd-server-repositories'
import {
  stageRemoteKnotportdMigrationBlobChunk,
  stageRemoteKnotportdMigrationSnapshotChunk
} from '../migration/transfers/knotportd-migration-chunk-client'
import { readRemoteKnotportdMigrationCapabilities } from '../migration/catalog/knotportd-migration-capabilities-client'
import { abortRemoteKnotportdMigrationCatalogByReference } from '../migration/catalog/knotportd-migration-catalog-reference-client'
import {
  enableRemoteKnotportdAutomation,
  type EnableServerAutomation
} from '../../persistence/migrating-knotportd-catalog/retained-source/knotportd-migration-moved-automations'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'
import type { KnotportdManagedConversionArgs } from './knotportd-runtime-conversion'

import {
  listRemoteKnotportdFolderCatalog,
  type KnotportdServerFolderCatalog
} from '../migration/linking/knotportd-server-folder-workspaces'

export function knotportdMigrationDestinationFor(
  environment: KnownRuntimeEnvironment
): KnotportdMigrationDestinationCatalog {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return {
    readState: (manifest) =>
      readRemoteKnotportdMigrationCatalogState(pairingCode, manifest, options),
    stage: (manifest) => stageRemoteKnotportdMigrationCatalog(pairingCode, manifest, options),
    commit: (manifest) => commitRemoteKnotportdMigrationCatalog(pairingCode, manifest, options),
    abort: (manifest) => abortRemoteKnotportdMigrationCatalog(pairingCode, manifest, options),
    abortByReference: (manifest) =>
      abortRemoteKnotportdMigrationCatalogByReference(pairingCode, manifest, options),
    stageChunk: (request) =>
      stageRemoteKnotportdMigrationSnapshotChunk(pairingCode, request, options),
    readCapabilities: () => readRemoteKnotportdMigrationCapabilities(pairingCode, options),
    stageBlobChunk: (request) =>
      stageRemoteKnotportdMigrationBlobChunk(pairingCode, request, options)
  }
}

export function knotportdServerRepositoriesFor(
  environment: KnownRuntimeEnvironment
): Promise<KnotportdServerRepository[]> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteKnotportdRepositories(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function knotportdServerFolderCatalogFor(
  environment: KnownRuntimeEnvironment
): Promise<KnotportdServerFolderCatalog> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteKnotportdFolderCatalog(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function knotportdServerAutomationEnablerFor(
  environment: KnownRuntimeEnvironment
): EnableServerAutomation {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return (automation) => enableRemoteKnotportdAutomation(pairingCode, automation, options)
}

export function conversionCollaborators(): Pick<
  KnotportdManagedConversionArgs,
  | 'destinationFor'
  | 'serverRepositoriesFor'
  | 'serverFolderCatalogFor'
  | 'serverAutomationEnablerFor'
  | 'censusHost'
  | 'isBridgedPaneLease'
  | 'releaseDirectSession'
> {
  return {
    destinationFor: knotportdMigrationDestinationFor,
    serverRepositoriesFor: knotportdServerRepositoriesFor,
    serverFolderCatalogFor: knotportdServerFolderCatalogFor,
    serverAutomationEnablerFor: knotportdServerAutomationEnablerFor,
    censusHost: (target) => censusHostRelayTerminalsFor(target)(),
    isBridgedPaneLease: isBridgeableLease,
    releaseDirectSession: disconnectRegisteredSshTarget
  }
}
