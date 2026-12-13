import { KNOTPORTD_MIGRATION_SSH_RELAY_SOURCE_KIND } from '../../../shared/knotportd-migration/knotportd-migration-source-kind'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { collectKnotportdMigrationSourceCatalog } from '../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-source-catalog'
import type { Store } from '../../persistence/loading-store/store'
import { createKnotportdMigrationManifest } from '../../persistence/migrating-knotportd-catalog/source/catalog/knotportd-migration-manifest-export'
import { IDENTITY_KNOTPORTD_MIGRATION_PATH_REWRITER } from '../../persistence/migrating-knotportd-catalog/path-rewrite/knotportd-migration-path-rewrite'
import type {
  KnotportdMigrationSource,
  KnotportdMigrationSourceCutoverPort
} from '../../managed-server/migration/cutover/knotportd-migration-source'
import { assertKnotportdMigrationSourceUnchanged } from './knotportd-migration-source-assertions'
import {
  fenceKnotportdMigrationSource,
  releaseKnotportdMigrationFence,
  resolveKnotportdMigrationFence
} from './knotportd-migration-source-fence'
import {
  assessKnotportdMigrationTerminals,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from './knotportd-migration-terminal-gate'
import type { SshTargetKnotportdClaims } from '../targets/ssh-target-knotportd-claims'
import type { KnotportdMigrationPreflightStore } from '../targets/ssh-target-knotportd-preflight'
import type { KnotportdMigrationPaneLeasePredicate } from './knotportd-migration-bridged-panes'

type SshRelayCutoverDeps = {
  userDataPath: string
  store: KnotportdMigrationPreflightStore
  claims: SshTargetKnotportdClaims
  /** Rebuild copied stores for every check so later edits remain visible. */
  freshSource?: () => KnotportdMigrationPreflightStore
  signal?: AbortSignal
}

export function sshRelayMigrationCutoverPort(
  deps: SshRelayCutoverDeps
): KnotportdMigrationSourceCutoverPort {
  return {
    verifyFence: (cutover) =>
      assertKnotportdMigrationSourceUnchanged(
        { userDataPath: deps.userDataPath, store: deps.freshSource?.() ?? deps.store },
        cutover
      ),
    releaseFence: (cutover) => releaseKnotportdMigrationFence(deps, cutover)
  }
}

export function createSshRelayMigrationSource(
  deps: SshRelayCutoverDeps & {
    store: KnotportdMigrationPreflightStore &
      Pick<Store, 'getSshRemotePtyLeases' | 'markSshRemotePtyLease'>
    target: SshTarget
    /** Every relay endpoint on the host's account; without it exit can never be proven. */
    censusHost?: CensusHostRelayTerminals | null
    isBridgedPaneLease?: KnotportdMigrationPaneLeasePredicate
  }
): KnotportdMigrationSource {
  const { userDataPath, store, target } = deps
  return {
    ...sshRelayMigrationCutoverPort(deps),
    kind: KNOTPORTD_MIGRATION_SSH_RELAY_SOURCE_KIND,
    journalKey: target.id,
    collectCatalog: () => collectKnotportdMigrationSourceCatalog(store, target),
    exportManifest: (options = {}) =>
      createKnotportdMigrationManifest(store, target, {
        ...options,
        rewrite: IDENTITY_KNOTPORTD_MIGRATION_PATH_REWRITER
      }),
    assessTerminals: () => assessKnotportdMigrationTerminals(store, target.id, deps.censusHost),
    retireProvenExitedTerminals: (proof) => retireProvenExitedLeases(store, target.id, proof),
    resolveFence: () => resolveKnotportdMigrationFence(userDataPath, target),
    acquireFence: (args) =>
      fenceKnotportdMigrationSource({
        userDataPath,
        store,
        claims: deps.claims,
        targetId: target.id,
        isBridgedPaneLease: deps.isBridgedPaneLease,
        ...args
      })
  }
}
